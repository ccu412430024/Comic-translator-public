import base64
from copy import deepcopy
import json
import http.client
import threading
import time
import unittest

from PIL import Image

from comic_pipeline.chapter_translation import understand_chapter, translation_reference
from comic_pipeline.reader import ReaderService, ReaderProcessor, png_bytes
from comic_pipeline.translation import GeminiTranslator
from comic_pipeline.reader_http import ReaderHTTPServer
from test_reader import finished
from test_reader_processing import FakeEngine

BOOK='pixiv:episode:12345'


class Client:
    model='gemini-test'
    def __init__(self):self.calls=[]
    def generate_json(self,prompt,images,schema,**options):
        self.calls.append((prompt,deepcopy(schema),len(images),options))
        if 'overview' in schema['properties']:
            return dict(overview='本話共同參考',glossary=[],voices=[],uncertainties=[]),dict(usage=dict(totalTokenCount=10))
        ids=schema['properties']['translations']['items']['properties']['id']['enum']
        return dict(translations=[dict(id=i,text='明天見面吧。') for i in ids],memory_update=getattr(self,'delta',{})),dict(usage=dict(totalTokenCount=20))


class ChapterTests(unittest.TestCase):
    def setUp(self):
        self.client=Client();self.engine=FakeEngine()
        processor=ReaderProcessor(self.engine,lambda *_:GeminiTranslator(self.client))
        self.service=ReaderService(processor);self.addCleanup(self.service.close)
        self.service.configure(dict(key='test-not-a-credential'))
        work=self.service.memory.create('Synthetic chapter')
        self.options=dict(book_ref=BOOK,work_id=work['id'],catalogue_id=work['id'],catalogue_epoch=work['epoch'],
            translator='gemini',model='gemini-test',cleaning='standard',layout='contour',mode='standard',prefetch_parallelism=2)
        self.service.chapters.client_factory=lambda _:self.client

    def frame(self,position):
        image=Image.new('RGB',(360,240),(255-position,255,255))
        encoded='data:image/png;base64,'+base64.b64encode(png_bytes(image)).decode()
        # A spread has two independent physical identities, including empty pages.
        ids=[2*(position-1),2*(position-1)+1]
        return dict(position=position,width=360,height=240,image=encoded,
            native_source=dict(image=encoded,pages=[dict(index=ids[0],bbox=[180,0,360,240]),dict(index=ids[1],bbox=[0,0,180,240])]),
            page_identity=dict(book_ref=BOOK,pages=[dict(index=ids[0],bbox=[.5,0,1,1]),dict(index=ids[1],bbox=[0,0,.5,1])]),
            sample=[255]*(96*64*4))

    def ready(self,count=2,**options):
        identifier=self.service.chapters.create(dict(self.options,positions=list(range(1,count+1)),**options))['id']
        for p in range(1,count+1):self.service.chapters.upload(identifier,self.frame(p))
        self.assertEqual(self.client.calls,[],'No generation before all pages are collected')
        self.service.chapters.understand(identifier)
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            status=self.service.chapters.status(identifier)
            if status['state']!='understand':break
            time.sleep(.01)
        self.assertEqual(status['state'],'ready',status)
        return identifier

    def test_joint_understanding_and_translation_keep_unread_pages_out_of_live_memory(self):
        identifier=self.ready()
        self.assertEqual(self.client.calls[0][2],2)
        branch=self.service.create_prefetch(dict(self.options,chapter_id=identifier))['id']
        jobs=[]
        for p in (1,2):
            jobs.append(self.service.submit_prefetch(branch,dict(page_id=str(p),image=f'chapter:{identifier}:{p}')))
        for job in jobs:
            result=finished(self.service,job['id']);self.assertEqual(result['state'],'done',result.get('error'))
        self.assertEqual(self.engine.calls['detect'],2,'Prepared OCR must be reused for rendering')
        self.assertEqual(self.engine.calls['ocr'],2)
        for prompt,schema,_,options in self.client.calls[1:]:
            self.assertIn('COMPLETE CURRENT CHAPTER REFERENCE',prompt)
            self.assertIn('"screen":1',prompt);self.assertIn('"screen":2',prompt)
            self.assertIn('CURRENT requested block IDs',prompt)
            self.assertIn('chapter:',options['cache_scope'])
        store=self.service.chapters.store
        pages=store.pages(identifier)['pages']
        self.assertEqual([p['page_index'] for p in pages],[0,1,2,3])
        self.assertTrue(all(p['read_at'] is None for p in pages))
        self.assertEqual(self.service.memory.get(self.options['work_id'])['pages'],0)
        # Jump to the last spread. Earlier untranslated/unread history stays unread.
        self.service.activate_prefetch(branch,dict(book_ref=BOOK,page_id='2'))
        self.assertEqual(self.service.memory.get(self.options['work_id'])['pages'],2)
        self.assertEqual([p['page_index'] for p in store.pages(identifier)['pages'] if p['read_at'] is not None],[2,3])
        self.service.activate_prefetch(branch,dict(book_ref=BOOK,page_id='1'))
        self.assertEqual(self.service.memory.get(self.options['work_id'])['pages'],4)
        self.assertEqual(self.service.chapters.status(identifier)['state'],'done')
        self.assertEqual(self.service.chapters.status(identifier)['gemini_tokens'],50,'Spread token use must not be counted twice')
        export=self.service.library.export(self.options['work_id'])
        self.assertEqual(len(export['chapter_runs'][0]['pages']),4)
        serialized=json.dumps(export)
        self.assertNotIn('data:image',serialized)
        self.assertNotIn('test-not-a-credential',serialized)

    def test_incomplete_source_never_calls_gemini_and_stop_releases_source_ram(self):
        identifier=self.service.chapters.create(dict(self.options,positions=[1,2]))['id']
        self.service.chapters.upload(identifier,self.frame(1))
        with self.assertRaises(ValueError):self.service.chapters.understand(identifier)
        with self.assertRaises(ValueError):self.service.chapters.upload(identifier,dict(self.frame(2),page_identity=self.frame(1)['page_identity']))
        self.assertEqual(self.client.calls,[])
        self.service.chapters.cancel(identifier)
        self.assertNotIn(identifier,self.service.chapters.tasks)
        with self.assertRaises(ValueError):self.service.chapters.source(identifier,1)

    def test_bookwalker_does_not_guess_chapter_boundaries(self):
        with self.assertRaises(ValueError):self.service.chapters.create(dict(self.options,positions=[1],book_ref='bookwalker:11111111-2222-4333-8444-555555555555'))

    def test_native_page_fingerprints_survive_worker_metadata_restore_without_entering_exports(self):
        identifier=self.service.chapters.create(dict(self.options,positions=[1]))['id']
        frame=self.frame(1);proof=base64.b64encode(bytes([127])*(32*48*4)).decode()
        frame.update(native_pages=True,page_fingerprints=[dict(index=p['index'],width=180,height=240,rgba=proof) for p in frame['page_identity']['pages']])
        self.service.chapters.upload(identifier,frame)
        metadata=self.service.chapters.frames(identifier)['frames'][0]
        self.assertTrue(metadata['native_pages']);self.assertEqual(metadata['page_fingerprints'],frame['page_fingerprints'])
        self.assertNotIn(proof,json.dumps(self.service.library.export(self.options['work_id'])))

    def test_selected_memory_capacity_and_lossless_source_survive_joint_understanding(self):
        identifier=self.ready(1,chapter_memory_mib=2048)
        task=self.service.chapters.tasks[identifier];cache=task['sources']
        self.assertEqual(self.service.chapters.status(identifier)['source_cache']['memory_limit'],2048*1024*1024)
        self.assertNotIn('payload',task['frames'][1])
        source=self.service.chapters.source(identifier,1);expected=self.frame(1)
        self.assertEqual(source['image'],expected['image']);self.assertEqual(source['native_source'],expected['native_source'])
        with self.assertRaises(ValueError):cache.preview(1)
        self.assertEqual(self.service.chapters.store.load(identifier)['options']['chapter_memory_mib'],2048)
        self.service.chapters.cancel(identifier)
        self.assertEqual(cache.status()['memory_bytes'],0)

    def test_rerender_preserves_original_usage_and_observations_and_clear_removes_chapter_data(self):
        self.client.delta=dict(scene=dict(text='約好明天見面',certainty='explicit',evidence=[dict(id='b0001',quote='明日会おう')]))
        identifier=self.ready(1)
        branch=self.service.create_prefetch(dict(self.options,chapter_id=identifier))['id']
        first=self.service.submit_prefetch(branch,dict(page_id='1',image=f'chapter:{identifier}:1'))
        self.assertEqual(finished(self.service,first['id'])['state'],'done')
        self.service.activate_prefetch(branch,dict(book_ref=BOOK,page_id='1'))
        before=self.service.chapters.store.pages(identifier)
        self.assertTrue(any(p['observations']['scene'] for p in before['pages']))
        second=finished(self.service,self.service.submit(dict(self.options,**self.frame(1),chapter_id=identifier))['id'])
        self.assertEqual(second['state'],'done',second.get('error'))
        self.assertTrue(second['metrics']['translation_cached'])
        self.assertEqual(self.service.chapters.status(identifier)['gemini_tokens'],30)
        self.assertEqual([p['observations'] for p in self.service.chapters.store.pages(identifier)['pages']],[p['observations'] for p in before['pages']])
        self.assertEqual(len(self.client.calls),2)
        work=self.service.memory.get(self.options['work_id'])
        self.service.manage_work(work['id'],'clear-translations',dict(version=work['data_version']))
        self.assertEqual(self.service.chapters.store.list(work['id']),[])
        with self.assertRaises(ValueError):self.service.chapters.store.load(identifier)

    def test_model_scope_and_changed_original_cannot_reuse_chapter_guide(self):
        identifier=self.ready(1)
        with self.assertRaises(ValueError):self.service.submit(dict(self.options,**self.frame(1),chapter_id=identifier,model='gemini-other'))
        changed=self.frame(1)
        changed['native_source']['image']='data:image/png;base64,'+base64.b64encode(png_bytes(Image.new('RGB',(360,240),'black'))).decode()
        with self.assertRaises(ValueError):self.service.submit(dict(self.options,**changed,chapter_id=identifier))

    def test_http_upload_returns_before_slow_ocr_and_persists_page_results(self):
        server=ReaderHTTPServer(('127.0.0.1',0),service=self.service)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        def close():
            server.shutdown();server.service=None;server.server_close();thread.join()
        self.addCleanup(close)
        port=server.server_address[1]
        def request(path,data=None):
            connection=http.client.HTTPConnection('127.0.0.1',port,timeout=3)
            connection.request('GET' if data is None else 'POST',path,None if data is None else json.dumps(data),
                dict(Origin=f'http://127.0.0.1:{port}',**{'Content-Type':'application/json'}))
            response=connection.getresponse();value=json.loads(response.read());status=response.status;connection.close();return status,value
        status,created=request('/api/chapters',dict(self.options,positions=[1]));self.assertEqual(status,201,created)
        identifier=created['id'];release=threading.Event();entered=threading.Event();self.addCleanup(release.set)
        original=self.engine.recognize
        def slow(*args):entered.set();release.wait(3);return original(*args)
        self.engine.recognize=slow
        status,result=request(f'/api/chapters/{identifier}/frames',self.frame(1))
        self.assertEqual(status,202,result);self.assertTrue(entered.wait(1));self.assertFalse(release.is_set())
        self.assertEqual(request(f'/api/chapters/{identifier}')[1]['uploaded_frames'],0)
        release.set()
        deadline=time.monotonic()+3
        while time.monotonic()<deadline and request(f'/api/chapters/{identifier}')[1]['uploaded_frames']<1:time.sleep(.01)
        self.assertEqual(request(f'/api/chapters/{identifier}/understand',{})[0],202)
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            state=request(f'/api/chapters/{identifier}')[1]['state']
            if state=='ready':break
            time.sleep(.01)
        self.assertEqual(state,'ready')
        _,branch=request('/api/prefetch',dict(self.options,chapter_id=identifier))
        _,job=request(f"/api/prefetch/{branch['id']}/pages",dict(page_id='1',image=f'chapter:{identifier}:1'))
        self.assertEqual(finished(self.service,job['id'])['state'],'done')
        status,data=request(f'/api/chapters/{identifier}/pages');self.assertEqual(status,200);self.assertEqual(len(data['pages']),2)
        status,data=request('/api/chapters?work='+self.options['work_id']);self.assertEqual(status,200);self.assertEqual(data['runs'][0]['pages'],2)
        self.assertEqual(request('/api/chapters?work=does-not-exist')[0],404)

    def test_image_batches_each_receive_full_source_then_merge_a_single_guide(self):
        frames=[dict(position=i,identity=dict(pages=[dict(index=i)]),analysis=dict(blocks=[dict(id='b1',source_text=f'原文{i}')]),
            source_digest=str(i),preview=b'png') for i in range(1,26)]
        context,usage=understand_chapter(self.client,frames,{},lambda *_:None)
        self.assertEqual([c[2] for c in self.client.calls],[24,1,0])
        for prompt,*_ in self.client.calls:self.assertIn('原文1',prompt);self.assertIn('原文25',prompt)
        self.assertEqual(len(context['sources']),25);self.assertEqual(len(usage),3)
        self.assertIn('not current-page evidence',translation_reference(context))


if __name__=='__main__':unittest.main()
