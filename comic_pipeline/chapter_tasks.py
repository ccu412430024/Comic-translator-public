"""Collect/OCR a full chapter before any page is translated; no image files."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import base64
import hashlib
import secrets
import threading
import time

from .chapter_store import ChapterStore
from .chapter_cache import ChapterCache,memory_mib,DEFAULT_MEMORY_MIB
from .chapter_translation import MAX_CHAPTER_FRAMES,chapter_sources,understand_chapter
from .gemini import GeminiError, GeminiCancelled, valid_model
from .memory_budget import MEMORY_TOKEN_BUDGET,memory_token_limit
from .native_resolution import decode_native
from .page_identity import validate_identity
from .reader_platforms import chapter_ref
from .translation import TranslationError


def physical_hashes(image,pages):
    result={}
    for p in pages:
        crop=image.crop(p['bbox'])
        result[str(p['index'])]=hashlib.sha256(crop.tobytes()+str(crop.size).encode()).hexdigest()
    return result


class ChapterTasks:
    def __init__(self,service,client_factory=None):
        self.service=service;self.store=ChapterStore(service.memory);self.tasks={};self.lock=threading.RLock()
        self.pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='comic-chapter')
        self.client_factory=client_factory or (lambda settings:service.processor.make_translator('gemini',settings).client)

    def create(self,payload):
        from .reader import MODES
        from .reader_options import CLEANING,LAYOUTS,capabilities
        from .ocr_backend import OCR_MODELS,DEFAULT_OCR
        book=payload.get('book_ref');positions=payload.get('positions')
        if not chapter_ref(book) or not isinstance(positions,list) or not 1<=len(positions)<=MAX_CHAPTER_FRAMES or positions!=list(range(1,len(positions)+1)):
            raise ValueError('整話翻譯需要完整且有明確章節邊界的頁序')
        if payload.get('translator','gemini')!='gemini':raise ValueError('整話共同理解需要 Gemini')
        capacity=memory_mib(payload.get('chapter_memory_mib',DEFAULT_MEMORY_MIB))
        mode=payload.get('mode','standard');ocr=payload.get('ocr_model',DEFAULT_OCR)
        cleaning=payload.get('cleaning','standard');layout=payload.get('layout','contour')
        if mode not in MODES or ocr not in OCR_MODELS or cleaning not in CLEANING or layout not in LAYOUTS:raise ValueError('整話處理選項無效')
        available=capabilities()
        for group,name in [('cleaning',cleaning),('layout',layout)]:
            if not available[group][name]['available']:raise ValueError(available[group][name]['reason'])
        if ocr!=DEFAULT_OCR and not available.get('ocr',{}).get(ocr,{}).get('available'):raise ValueError('所選 OCR 模型尚未備妥')
        with self.service.lock:
            self.service._check_gpu_request(payload)
            catalogue=self.service._catalogue_selection(payload)
            if not catalogue:raise ValueError('請先在插件建立或選擇這部作品，再開始整話翻譯')
            self.service.library.assert_selection(payload.get('work_id',''),catalogue['catalogue_id'],book)
            model=payload.get('model',self.service._model)
            if not valid_model(model):raise ValueError('Gemini 模型無效')
            settings=dict(key=self.service._key,model=model,mode=mode,ocr_model=ocr,cleaning=cleaning,layout=layout,gpu_epoch=self.service.gpu_epoch,
                **self.service._connection_snapshot(payload),**catalogue)
            if settings['gemini_backend']=='vertex':settings['key']=''
            if not settings['key'] and settings['gemini_backend']!='vertex':raise ValueError('請先設定 Gemini 連線')
            for key,choices in [('gemini_cache',{'off','explicit'}),('gemini_tier',{'standard','priority'})]:
                value=payload.get(key,'off' if key=='gemini_cache' else 'standard')
                if value not in choices:raise ValueError('Gemini 快取或服務等級無效')
                settings[key]=value
            settings['chapter_memory_mib']=capacity
            settings['memory_tokens']=memory_token_limit(payload.get('memory_tokens',MEMORY_TOKEN_BUDGET))
            settings['work_id']=payload.get('work_id','');settings['segment_id']=payload.get('segment_id','')
            if settings['work_id']:
                selected,segment=self.service.memory.selection(settings['work_id'],settings['segment_id'])
                settings.update(segment_id=segment,memory_signature=[selected['epoch'],selected['revision']])
        options={k:v for k,v in settings.items() if not k.startswith('_') and k!='key'}
        identifier=secrets.token_hex(12);event=threading.Event();settings['_cancel_event']=event
        task=dict(id=identifier,book_ref=book,positions=positions,settings=settings,options=options,event=event,
            frames={},sources=ChapterCache(limit=capacity*1024*1024),state='collecting',message='正在預讀整話原圖與文字',usage=[],touched=time.monotonic())
        with self.lock:
            active=[t for t in self.tasks.values() if not t['event'].is_set()]
            if len(active)>=2:self.cancel(active[0]['id'])
            self.tasks[identifier]=task
        self.store.create(identifier,catalogue['catalogue_id'],book,options)
        return self.status(identifier)

    def _task(self,identifier):
        task=self.tasks.get(identifier)
        if not task or task['event'].is_set():raise ValueError('整話處理已停止或服務已重啟，請重新開始')
        return task

    def _progress(self,task,state,message):
        if task['event'].is_set():raise GeminiCancelled('整話翻譯已停止')
        task.update(state=state,message=message,touched=time.monotonic())
        self.store.update(task['id'],state,message)

    def upload(self,identifier,payload):
        from .reader import decode_image
        task=self._task(identifier);position=payload.get('position')
        if task['state'] not in ('collecting','ocr') or type(position) is not int or position not in task['positions']:raise ValueError('整話來源頁序無效')
        if position in task['frames']:return self.status(identifier)
        if position!=len(task['frames'])+1:raise ValueError('請按原始順序傳送整話頁面')
        identity=validate_identity(payload.get('page_identity'))
        if not identity or identity['book_ref']!=task['book_ref']:raise ValueError('頁面不屬於本次整話翻譯')
        prior={p['index'] for frame in task['frames'].values() for p in frame['identity']['pages']}
        if prior.intersection(p['index'] for p in identity['pages']):raise ValueError('整話來源包含重複頁面')
        samples=payload.get('sample')
        if not isinstance(samples,list) or len(samples)!=96*64*4 or any(type(n) is not int or not 0<=n<=255 for n in samples):raise ValueError('閱讀器畫面比對資料無效')
        if not all(type(payload.get(k)) is int and 128<=payload[k]<=8192 for k in ('width','height')):raise ValueError('閱讀器顯示尺寸無效')
        raw=dict(image=payload.get('image'),native_source=payload.get('native_source'),page_identity=identity)
        decoded=decode_native(raw['native_source'],identity,decode_image)
        if not decoded:raise ValueError('整話翻譯需要閱讀器原圖')
        self._progress(task,'ocr',f"正在辨識整話文字（{position}/{len(task['positions'])}）")
        analysis,preview=self.service.processor.analyze_native(decoded['_native_image'],task['settings']['mode'],task['settings']['ocr_model'],
            lambda *_:self._check(task))
        analysis['physical_hashes']=physical_hashes(decoded['_native_image'],decoded['_native_pages'])
        metadata=dict(position=position,width=payload['width'],height=payload['height'],source_pages=[p['index'] for p in identity['pages']],
            sample_b64=base64.b64encode(bytes(samples)).decode(),page_identity={k:v for k,v in identity.items() if k!='chapter_order'})
        fingerprints=payload.get('page_fingerprints')
        if payload.get('native_pages') is True and isinstance(fingerprints,list) and len(fingerprints)==len(identity['pages']):
            try:
                if sorted(p['index'] for p in fingerprints)!=sorted(p['index'] for p in identity['pages']):raise ValueError()
                for p in fingerprints:
                    if not all(type(p.get(k)) is int and 16<=p[k]<=8192 for k in ('width','height')) or len(base64.b64decode(p['rgba'],validate=True))!=32*48*4:raise ValueError()
                metadata.update(native_pages=True,page_fingerprints=[{k:p[k] for k in ('index','width','height','rgba')} for p in fingerprints])
            except (ValueError,TypeError,KeyError):raise ValueError('原始頁圖比對資料無效') from None
        if isinstance(payload.get('surface_regions'),list) and len(payload['surface_regions'])<=2:metadata['surface_regions']=deepcopy(payload['surface_regions'])
        cache=task['sources']
        try:
            cache.put_source(position,raw);cache.put_preview(position,preview)
            frame=dict(position=position,identity=identity,analysis=analysis,preview=lambda:cache.preview(position),preview_size=len(preview),source_digest=decoded['_native_digest'],metadata=metadata)
            self._check(task)
            self.store.frame(identifier,position,identity,decoded['_native_digest'],analysis)
        except BaseException:
            cache.discard('source',position);cache.discard('preview',position)
            raise
        task['frames'][position]=frame
        return self.status(identifier)

    def enqueue_upload(self,identifier,payload):
        # Return before GPU inference: a long OCR pass must not leave a browser
        # service-worker fetch waiting more than Chrome's response deadline.
        with self.lock:
            task=self._task(identifier)
            if task.get('upload_pending'):raise ValueError('上一頁仍在辨識中')
            if task['state'] not in ('collecting','ocr'):raise ValueError('本話目前無法增加原圖')
            task['upload_pending']=True
            self.pool.submit(self._upload_task,task,payload)
        return self.status(identifier)

    def _upload_task(self,task,payload):
        try:self.upload(task['id'],payload)
        except Exception as error:
            state='canceled' if task['event'].is_set() else 'error'
            message=str(error) if isinstance(error,(ValueError,TranslationError)) else '整話文字辨識未完成，請檢查模型後重新開始'
            self.store.update(task['id'],state,message)
        finally:task['upload_pending']=False

    def _check(self,task):
        if task['event'].is_set():raise GeminiCancelled('整話翻譯已停止')
        self.service._catalogue_selection(task['settings'])
        self.service._check_gpu_request(task['settings'])

    def understand(self,identifier):
        task=self._task(identifier)
        if task['state'] in ('understand','ready','done','translating'):return self.status(identifier)
        if set(task['frames'])!=set(task['positions']):raise ValueError('整話原圖尚未完整取得')
        self._progress(task,'understand','正在結合整話內容建立共同翻譯參考')
        self.pool.submit(self._understand,task)
        return self.status(identifier)

    def _understand(self,task):
        try:
            self._check(task);frames=[task['frames'][p] for p in task['positions']]
            chapter_sources(frames)
            earlier={}
            settings=task['settings']
            if settings.get('work_id'):
                selection,segment=self.service.memory.selection(settings['work_id'],settings['segment_id'])
                earlier=self.service.memory.context(selection,segment,'chapter-start',frames[0]['analysis']['blocks'],frames[0]['identity'],token_limit=settings['memory_tokens'],cache_fixed=settings['gemini_cache']=='explicit')
            context,usage=understand_chapter(self.client_factory(settings),frames,earlier,
                lambda state,message:self._progress(task,state,message))
            self._check(task);task['context']=context;task['usage']=usage
            task.update(state='ready',message='整話共同參考已完成，正在逐頁翻譯與保存')
            self.store.update(task['id'],'ready',task['message'],context,usage)
            for frame in frames:
                frame.pop('preview',None);task['sources'].discard('preview',frame['position'])
        except Exception as error:
            state='canceled' if task['event'].is_set() or isinstance(error,GeminiCancelled) else 'error'
            message=str(error) if isinstance(error,(GeminiError,TranslationError)) else '整話理解未完成，請檢查模型與連線後重新開始'
            task.update(state=state,message=message);self.store.update(task['id'],state,message)

    def status(self,identifier):
        run=self.store.load(identifier);task=self.tasks.get(identifier)
        frames=task['frames'] if task else {}
        with self.service.memory.lock:
            translated=self.service.memory.db.execute('SELECT COUNT(*) FROM chapter_pages WHERE run_id=?',(identifier,)).fetchone()[0]
        return dict(id=identifier,book_ref=run['book_ref'],state=run['state'],message=run['message'],
            uploaded_frames=len(frames),total_frames=len(task['positions']) if task else 0,
            source_pages=sum(len(f['identity']['pages']) for f in frames.values()),translated_pages=translated,
            source_cache=task['sources'].status() if task else None,
            gemini_tokens=sum(u.get('usage',{}).get('totalTokenCount',0) for u in run['usage']))

    def frames(self,identifier):
        task=self._task(identifier)
        return dict(frames=[f['metadata'] for _,f in sorted(task['frames'].items())])

    def source(self,identifier,position):
        task=self._task(identifier)
        if not task.get('context') or position not in task['frames']:raise ValueError('整話翻譯尚未備妥')
        payload=task['sources'].source(position);self._check(task);return payload

    def resolve(self,identifier,mode,settings):
        run=self.store.load(identifier);identity=settings.get('page_identity');options=run['options']
        if not run['context'].get('sources') or not identity or identity['book_ref']!=run['book_ref']:raise ValueError('整話參考與目前閱讀頁面未能對應')
        for key in ('model','ocr_model','gemini_backend','vertex_project','vertex_location','catalogue_id','catalogue_epoch','work_id','segment_id','memory_tokens','gemini_cache'):
            if options.get(key,'')!=settings.get(key,''):raise ValueError('作品或模型設定已變更，請重新開始整話翻譯')
        if mode!=options['mode']:raise ValueError('文字偵測方式已變更，請重新開始整話翻譯')
        native=settings.get('_native_image')
        if native is None:raise ValueError('整話翻譯需要原圖')
        cached=self.store.cached(identifier,settings['_native_digest'])
        if cached:
            prepared=cached['analysis']
        else:
            with self.service.memory.lock:
                rows=self.service.memory.db.execute('SELECT analysis FROM chapter_frames WHERE run_id=?',(identifier,)).fetchall()
            expected={k:v for r in rows for k,v in __import__('json').loads(r[0]).get('physical_hashes',{}).items()}
            actual=physical_hashes(native,settings['_native_pages'])
            if any(expected.get(k)!=v for k,v in actual.items()):raise ValueError('本話原圖已變更，請重新開始整話翻譯')
            prepared=None
        return dict(_chapter_context=run['context'],_chapter_signature=run['context']['digest'],_chapter_prepared=prepared,
            _chapter_cached=cached['output'] if cached and cached['output'].get('blocks') else None)

    def record(self,identifier,job,result,settings):
        run=self.store.load(identifier)
        if run['book_ref']!=settings['page_identity']['book_ref']:raise ValueError('整話保存範圍無效')
        cached=self.store.cached(identifier,settings['_native_digest'])
        saved=result
        if not result.get('_memory_commit') and cached:
            saved=dict(result,_memory_commit=dict(delta=cached['output'].get('delta',{})))
        self.store.save_result(identifier,settings['_native_digest'],saved,settings['_native_identity'],settings['_native_image'].size,cached['analysis'] if cached else dict(blocks=[]))
        usage=run['usage']
        if not any(u.get('job_id')==job.id for u in usage):
            usage.append(dict(job_id=job.id,source_pages=[p['index'] for p in settings['page_identity']['pages']],
                usage=dict(totalTokenCount=result['metrics'].get('gemini_tokens',0)),timings=result['metrics'].get('timings',{}),
                translation_cached=result['metrics'].get('translation_cached',False)))
            self.store.update(identifier,run['state'],run['message'],usage=usage)
        total=self.status(identifier)
        task=self.tasks.get(identifier)
        expected=sum(len(f['identity']['pages']) for f in task['frames'].values()) if task else 0
        if expected and total['translated_pages']==expected:
            self.store.update(identifier,'done','整話譯文與逐頁資料已保存')

    def pinned(self,identifier):
        return bool(identifier in self.tasks and not self.tasks[identifier]['event'].is_set())

    def cancel(self,identifier):
        task=self.tasks.pop(identifier,None)
        if task:
            task['event'].set();task['sources'].close();task['frames'].clear()
            try:
                if self.store.load(identifier)['state']!='done':self.store.update(identifier,'canceled','整話處理已停止，已完成的逐頁紀錄保留')
            except ValueError:pass # The work may just have been deleted.
        return dict(stopped=True)

    def close(self):
        for identifier in list(self.tasks):self.cancel(identifier)
        self.pool.shutdown(wait=True,cancel_futures=True)
        for task in self.tasks.values():task['settings'].clear()
