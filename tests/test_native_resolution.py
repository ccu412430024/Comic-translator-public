import base64
from copy import deepcopy
import io
from types import SimpleNamespace
import unittest

import numpy as np
from PIL import Image

from comic_pipeline.native_resolution import decode_native, scale_blocks, NATIVE_POLICY
from comic_pipeline.reader import ReaderProcessor, ReaderService, decode_image, png_bytes
from comic_pipeline.work_memory import WorkMemory
from test_reader import finished
from test_reader_processing import FakeEngine


def encoded(image):
    return 'data:image/png;base64,'+base64.b64encode(png_bytes(image)).decode()


def page_identity():
    return dict(book_ref='ichicomi:episode:12200000000000000003',pages=[
        dict(index=8,bbox=[.5,0,1,1]),dict(index=9,bbox=[0,0,.5,1])])


class NativeEngine(FakeEngine):
    def __init__(self):
        super().__init__();self.shapes={}
    def detect(self,pixels):
        self.calls['detect']+=1;self.shapes['detect']=pixels.shape
        return [SimpleNamespace(xyxy=[200,100,400,600],bubble_xyxy=None,direction='vertical',
            font_color=[0,0,0],text_class='text_free')]
    def recognize(self,pixels,blocks):
        self.shapes['ocr']=pixels.shape
        return ['明日会おう。']
    def make_mask(self,pixels,blocks):
        self.shapes['mask']=pixels.shape;self.mask_boxes=deepcopy(blocks)
        return np.zeros(pixels.shape[:2],np.uint8)
    def clean(self,pixels,mask):
        self.shapes['clean']=pixels.shape
        return pixels.copy()


class Translator:
    requests=[];memory_delta={}
    def set_page_image(self,image):self.size=image.size
    def set_memory_context(self,context):self.context=context
    def translate(self,blocks):return {b['id']:'明天見面吧。' for b in blocks}


class NativeResolutionTests(unittest.TestCase):
    def setUp(self):
        self.original=Image.new('RGB',(2000,1000),'white')
        self.viewport=Image.new('RGB',(800,500),'white')
        self.bundle=dict(image=encoded(self.original),pages=[dict(index=9,bbox=[0,0,1000,1000]),dict(index=8,bbox=[1000,0,2000,1000])])
    def options(self,**extra):
        return dict(key='test',model='test',cleaning='standard',layout='contour',page_identity=page_identity(),
            **decode_native(self.bundle,page_identity(),decode_image),**extra)

    def test_detection_and_ocr_use_analysis_but_cleanup_and_lettering_use_native_pixels(self):
        engine=NativeEngine();translator=Translator();processor=ReaderProcessor(engine,lambda *_:translator)
        first=processor.process(self.viewport,'standard','test',self.options(),lambda *_:None)
        self.assertEqual(engine.shapes['detect'],(800,1600,3))
        self.assertEqual(engine.shapes['ocr'],(800,1600,3))
        self.assertEqual(translator.size,(1600,800))
        self.assertEqual(engine.shapes['mask'],(1000,2000,3))
        self.assertEqual(engine.shapes['clean'],(1000,2000,3))
        self.assertEqual(engine.mask_boxes[0]['bbox'],[250,125,500,750])
        self.assertEqual(first['blocks'][0]['bbox'],[250,125,500,750])
        self.assertEqual(Image.open(io.BytesIO(first['image'])).size,self.original.size)
        second=processor.process(self.viewport,'standard','test',self.options(),lambda *_:None)
        self.assertTrue(second['metrics']['translation_cached'])
        self.assertTrue(second['metrics']['cleaning_cached'])
        self.assertEqual(second['blocks'][0]['bbox'],first['blocks'][0]['bbox'])
        self.assertEqual(first['image'],second['image'])

    def test_memory_remains_in_analysis_space_and_survives_viewport_changes(self):
        memory=WorkMemory(':memory:');self.addCleanup(memory.close);work=memory.create('測試作品')
        first=ReaderProcessor(NativeEngine(),lambda *_:Translator(),memory).process(self.viewport,'standard','gemini',
            self.options(work_id=work['id']),lambda *_:None)
        commit=first['_memory_commit']
        self.assertEqual(commit['blocks'][0]['bbox'],[200,100,400,600])
        self.assertEqual(commit['image_size'],(1600,800))
        self.assertIn(NATIVE_POLICY,commit['mode'])
        self.assertTrue(memory.commit_page(commit))
        engine=NativeEngine()
        def unexpected(*_):raise AssertionError('Native-size rendering must reuse the saved analysis-space translation')
        second=ReaderProcessor(engine,unexpected,memory).process(Image.new('RGB',(1200,700),'white'),'standard','gemini',
            self.options(work_id=work['id']),lambda *_:None)
        self.assertTrue(second['metrics']['translation_cached'])
        self.assertEqual(engine.calls['detect'],0)
        self.assertEqual(second['blocks'][0]['bbox'],[250,125,500,750])
        self.assertTrue(memory.export(work['id'])['pages'][0]['page_key'].endswith(':9'))

    def test_bad_source_page_mapping_is_rejected(self):
        for pages in [[dict(index=7,bbox=[0,0,1000,1000]),dict(index=8,bbox=[1000,0,2000,1000])],
                      [dict(index=8,bbox=[0,0,1500,1000]),dict(index=9,bbox=[1000,0,2000,1000])],
                      [dict(index=8,bbox=[0,0,1000.5,1000]),dict(index=9,bbox=[1000,0,2000,1000])]]:
            with self.assertRaises(ValueError):decode_native(dict(self.bundle,pages=pages),page_identity(),decode_image)

    def test_all_reader_platforms_advertise_and_accept_native_page_inputs(self):
        refs=['bookwalker:11111111-2222-4333-8444-555555555555','pixiv:episode:12345',page_identity()['book_ref'],'kadocomi:episode:KC_0000010000000001_E']
        service=ReaderService(ReaderProcessor(NativeEngine(),lambda *_:Translator()))
        self.addCleanup(service.close)
        self.assertEqual(set(service.settings()['native_resolution']['platforms']),{'bookwalker','pixiv','ichicomi','kadocomi'})
        for ref in refs:
            identity=dict(page_identity(),book_ref=ref)
            with self.subTest(platform=ref.split(':')[0]):
                request=dict(image=encoded(self.viewport),native_source=self.bundle,page_identity=identity,
                    mode='standard',translator='google-web',cleaning='standard',layout='contour')
                job=finished(service,service.submit(request)['id'])
                self.assertEqual(job['state'],'done',job.get('error'))
                self.assertEqual(job['metrics']['native_resolution']['native_size'],[2000,1000])

    def test_scaled_regions_round_outwards_and_do_not_change_analysis_records(self):
        rows=[dict(bbox=[1,2,5,9],bubble_bbox=[0,0,9,10],layout_regions=[dict(bbox=[1,2,5,9])])]
        expected=deepcopy(rows);result=scale_blocks(rows,(10,10),(25,30))
        self.assertEqual(result[0]['bbox'],[2,6,13,27])
        self.assertEqual(result[0]['layout_regions'][0]['bbox'],result[0]['bbox'])
        self.assertEqual(rows,expected)

    def test_service_returns_a_native_size_overlay_and_keeps_viewport_pixels_out_of_the_result(self):
        service=ReaderService(ReaderProcessor(NativeEngine(),lambda *_:Translator()))
        self.addCleanup(service.close)
        request=dict(image=encoded(self.viewport),native_source=self.bundle,page_identity=page_identity(),
            mode='standard',translator='google-web',cleaning='standard',layout='contour')
        job=finished(service,service.submit(request)['id'])
        self.assertEqual(job['state'],'done',job.get('error'))
        overlay=Image.open(io.BytesIO(service.result_image(job['id'],overlay=True)))
        self.assertEqual(overlay.size,self.original.size)
        self.assertEqual(overlay.mode,'RGBA')
        self.assertEqual(job['metrics']['native_resolution']['analysis_size'],[1600,800])
        self.assertEqual(job['metrics']['native_resolution']['viewport_size'],[800,500])
        changed=self.original.copy();changed.putpixel((1900,900),(128,128,128))
        different=service.submit(dict(request,native_source=dict(self.bundle,image=encoded(changed))))
        self.assertNotEqual(different['id'],job['id'],'A matching viewport must not reuse different native source pixels')
        self.assertEqual(finished(service,different['id'])['state'],'done')

    def test_prefetch_transports_native_source_through_the_same_rendering_path(self):
        service=ReaderService(ReaderProcessor(NativeEngine(),lambda *_:Translator()))
        self.addCleanup(service.close);service.configure(dict(key='test-key'))
        branch=service.create_prefetch(dict(book_ref=page_identity()['book_ref'],mode='standard',
            translator='gemini',cleaning='standard',layout='contour'))
        job=service.submit_prefetch(branch['id'],dict(image=encoded(self.viewport),native_source=self.bundle,
            page_identity=page_identity(),page_id='1'))
        result=finished(service,job['id'])
        self.assertEqual(result['state'],'done',result.get('error'))
        self.assertEqual(result['metrics']['native_resolution']['native_size'],[2000,1000])
        self.assertEqual(Image.open(io.BytesIO(service.result_image(job['id'],overlay=True))).size,(2000,1000))

    def test_recognized_small_text_is_translated_under_its_own_id_and_mapped_to_its_source_location(self):
        received=[]
        class Engine(NativeEngine):
            def detect(self,pixels):
                return [SimpleNamespace(xyxy=[1200,600,1210,665],bubble_xyxy=[1000,200,1500,750],
                    direction='vertical',font_color=[0,0,0],text_class='text_bubble')]
            def recognize(self,pixels,blocks):return ['待って']
        class SmallTranslator(Translator):
            def translate(self,blocks):
                received.extend(deepcopy(blocks));return {b['id']:'等等' for b in blocks}
        original=Image.new('RGB',(3200,1600),'white')
        identity=page_identity()
        options=dict(key='test',model='test',cleaning='standard',layout='contour',
            page_identity=identity,_native_image=original,_native_identity=identity,
            _native_pages=[dict(index=9,bbox=[0,0,1600,1600]),dict(index=8,bbox=[1600,0,3200,1600])],
            _native_digest='small-text-integration')
        result=ReaderProcessor(Engine(),lambda *_:SmallTranslator()).process(self.viewport,'standard','test',options,lambda *_:None)
        self.assertEqual([(b['id'],b['source_text']) for b in received],[('b0001','待って')])
        self.assertEqual(result['blocks'][0]['bbox'],[2400,1200,2420,1330])
        self.assertEqual(result['blocks'][0]['translation'],'等等')
        info=result['metrics']['lettering'][0]
        self.assertEqual(info['id'],received[0]['id'])
        self.assertEqual(info['region_method'],'small-text-bounds')
        self.assertFalse(info['clipped'])
        self.assertFalse(info['overflow'])
        pixels=np.asarray(Image.open(io.BytesIO(result['image'])))
        changed=np.any(pixels!=255,axis=2)
        self.assertTrue(changed.any())
        changed[1200:1330,2400:2420]=False
        self.assertFalse(changed.any())


if __name__=='__main__':unittest.main()
