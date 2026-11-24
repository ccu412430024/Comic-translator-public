import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const root=new URL('../chrome-extension/',import.meta.url);
for(const file of ['readers/registry.js','readers/bookwalker.js','readers/pixiv.js','readers/kadocomi-meta.js','readers/kadocomi.js'])new Function(await readFile(new URL('../chrome-extension/'+file,import.meta.url),'utf8'))();

new Function(await readFile(new URL('gemini-connection.js',root),'utf8'))();
const compose=(await readFile(new URL('bookwalker-compose.js',root),'utf8')).replace('"./frame-utils.js"',JSON.stringify(new URL('frame-utils.js',root).href));
const composeUrl='data:text/javascript;base64,'+Buffer.from(compose).toString('base64');
const {rgbDifference,pageMatch}=await import(composeUrl);
const queueSource=(await readFile(new URL('read-ahead.js',root),'utf8')).replace('"./frame-utils.js"',JSON.stringify(composeUrl));
const {ReadAheadQueue}=await import('data:text/javascript;base64,'+Buffer.from(queueSource).toString('base64'));
const queueUrl='data:text/javascript;base64,'+Buffer.from(queueSource).toString('base64');
const chapterSource=(await readFile(new URL('chapter-ahead.js',root),'utf8')).replace("'./read-ahead.js'",JSON.stringify(queueUrl));
const {ChapterReadAheadQueue}=await import('data:text/javascript;base64,'+Buffer.from(chapterSource).toString('base64'));
const source=(await readFile(new URL('background.js',root),'utf8')).replace(/^import .*?;\r?\n/gm,'');
const cid='11111111-2222-4333-8444-555555555555',book_ref='bookwalker:'+cid;
const tab={id:7,windowId:1,url:'https://viewer.bookwalker.jp/03/30/viewer.html?cid='+cid};

function harness(connection={}, {sparseOverlay=false,nativeSources=false,bookRef=book_ref,chapterFrames=0,capacityFailures=0,pageProofs=false,viewportBias=0,wrongProof=false}={}){
  const book_ref=bookRef;
  let current=1,sequence=0,branches=0,blocked=null;
  const calls=[],messages=[],saved={},jobs=new Map();
  const pixels=(tag,width=96,height=64)=>new Uint8ClampedArray(width*height*4).fill(tag);
  const frame=position=>({position,width:2560,height:1239,rect:{x:0,y:0,width:1280,height:620},hash:'hash-'+position,image:'data:image/png;base64,page-'+position,...(nativeSources?{native_source:{image:'native-private-page-'+position,pages:[{index:position,bbox:[0,0,1440,2048]}]}}:{}),...(pageProofs?{native_pages:true,page_fingerprints:[{index:position,width:1440,height:2048,rgba:Buffer.alloc(32*48*4,position).toString('base64')}]}:{}),sample:Array.from(pixels(position)),background:'white',source_pages:[position],page_identity:{book_ref,pages:[{index:position,bbox:[0,0,1,1]}]},surface_regions:[{index:position,bbox:[.1,0,.9,1]}]});
  const response=value=>({ok:true,async json(){return value;}});
  const png=tag=>({tag,async arrayBuffer(){return new Uint8Array([tag]).buffer;}});
  const fetch=async(url,options)=>{
    if(url.startsWith('data:'))return {async blob(){return png(Number(url.match(/page-(\d+)/)[1]));}};
    const path=url.replace('http://127.0.0.1:8765',''),data=options?.body?JSON.parse(options.body):undefined;
    calls.push({path,data});
    if(path==='/api/settings')return response({reader_prefetch:true,reader_platforms:['bookwalker','pixiv','ichicomi','kadocomi'],bookwalker_prefetch:true,bookwalker_prefetch_version:2,prefetch_parallelism_max:5,prefetch_count_max:5,has_gemini_key:true,model:'gemini-test',gpu_epoch:4,native_resolution:{platforms:["bookwalker","pixiv","ichicomi","kadocomi"]},...connection});
    if(path==='/api/gpu/release')return response({state:'releasing',gpu_epoch:5});
    if(path==='/api/reader-diagnostics')return response({});
    if(path==='/api/chapters')return response({id:'chapter-run'});
    if(path==='/api/chapters/chapter-run/frames'&&!data)return response({frames:calls.filter(c=>c.path===path&&c.data).map(c=>{const {image,native_source,sample,...m}=c.data;return {...m,sample_b64:Buffer.from(sample).toString('base64')};})});
    if(path.startsWith('/api/chapters/'))return response({state:'ready',uploaded_frames:calls.filter(c=>c.path.endsWith('/frames')&&c.data).length});
    if(path==='/api/prefetch')return response({id:'branch-'+(++branches)});
    if(path==='/api/jobs'||path.endsWith('/pages')){
      if(path.endsWith('/pages')&&capacityFailures-->0)return {ok:false,status:400,async json(){return {error:'目前已有五張圖片等待處理，請稍後再試'};}};
      const position=Number(data.page_id||data.image.match(/page-(\d+)/)[1]);
      const job={id:'job-'+(++sequence),state:'done',metrics:{},image_url:'/image/'+position,...(sparseOverlay?{overlay_url:'/overlay/'+position}:{})};jobs.set(job.id,job);return response(job);
    }
    if(path.startsWith('/image/')||path.startsWith('/overlay/'))return {ok:true,async blob(){return png(Number(path.split('/').at(-1)));}};
    if(/^\/api\/jobs\/[^/]+$/.test(path)){
      if(blocked){const next=blocked;blocked=null;await next.promise;}
      const job=jobs.get(path.split('/').at(-1));if(!job)return {ok:false,async json(){return {error:'missing'};}};return response(job);
    }
    return response({ok:true});
  };
  const chrome={runtime:{id:'test',onMessage:{addListener(){}}},
    storage:{session:{async set(value){Object.assign(saved,structuredClone(value));},async get(key){return key===null?structuredClone(saved):{[key]:saved[key]};},async remove(key){delete saved[key];}}},
    tabs:{async sendMessage(id,message){messages.push({id,message});if(message.type==='comic:reader:prepare')return {frame:frame(current),book_ref};return {ok:true};}},
    scripting:{async executeScript(request){
      if(request.files){
        // Chrome rejects an entire executeScript call when any path repeats.
        const duplicate=request.files.find((file,i)=>request.files.indexOf(file)!==i);
        if(duplicate)throw Error("Duplicate file specified: '"+duplicate+"'.");
        if(request.files.includes('reader-content.js'))assert.ok(request.files.includes('floating-panel.js')&&request.files.indexOf('floating-panel.js')<request.files.indexOf('reader-content.js'),'Load shared controls before automatic reader');return [];
      }
      if(request.args){const input=request.args[0];if(input.chapter)return [{result:{book_ref,total:chapterFrames}}];if(input.include_native&&!chapterFrames)assert.equal(input.anchor_position,current);const positions=Array.from({length:input.count+1},(_,i)=>input.position+i*2);
        return [{result:{book_ref,positions,frames:positions.filter(p=>p===input.position||!input.known_positions?.includes(p)).map(p=>{const value=frame(p);value.image='data:image/png;base64,page-'+(p+viewportBias);if(wrongProof&&value.page_fingerprints)value.page_fingerprints[0].index++;if(!input.include_native)delete value.native_source;return value;}),native:{ready:true,...(nativeSources?{native_pages:true}:{})}}}];}
      return [{result:{frame:frame(current),book_ref}}];
    }}};
  const factory=new Function('chrome','fetch','createImageBitmap','btoa','setTimeout','rgbDifference','pageMatch','sample','ReadAheadQueue','ChapterReadAheadQueue','crypto',source+'\nreturn {startAhead,ahead,retargetAhead,restoreAhead,stopAhead,releaseGpu,running,currentStableFrame,handleAheadPage};');
  const api=factory(chrome,fetch,async blob=>({tag:blob.tag,width:2560,height:1239,close(){}}),value=>Buffer.from(value,'binary').toString('base64'),setTimeout,rgbDifference,pageMatch,(bitmap,w=160,h=96)=>pixels(bitmap.tag,w,h),ReadAheadQueue,ChapterReadAheadQueue,{randomUUID:()=> 'run'});
  return {api,calls,messages,saved,frame,set current(value){current=value;},get state(){return api.ahead.get(7);},blockJob(){let release;const promise=new Promise(resolve=>{release=resolve;});blocked={promise};return release;}};
}
const options={book_ref,prefetch_count:2,mode:'standard',ocr_model:'nar',translator:'gemini',model:'gemini-test',catalogue_id:'catalogue-a',catalogue_epoch:'epoch-a'};

test('native paper checks pass genuine content despite viewport sampling drift',async()=>{
  const h=harness({}, {nativeSources:true,pageProofs:true,viewportBias:10});await h.api.startAhead(tab,options);
  assert.equal(h.state.calibration.difference,10);assert.equal(h.state.calibration.page_difference,0);
  assert.equal(h.state.calibration.validation,'native-pages');
  const displayed=await h.state.queue.view({page_id:'3',sample:h.frame(3).sample,native_pages:true,page_fingerprints:h.frame(3).page_fingerprints});
  assert.ok(displayed.image);assert.ok(!displayed.needs_capture);
});

test('a wrong source page is rejected even when its composed viewport looks identical',async()=>{
  const h=harness({}, {nativeSources:true,pageProofs:true,wrongProof:true});await h.api.startAhead(tab,options);
  assert.equal(h.state.calibration.difference,0);assert.match(h.state.notice,/校準/);
  assert.ok(!h.calls.some(c=>c.path==='/api/jobs'));
});

test('page probes during old-queue shutdown keep watching and then display the replacement queue',async()=>{
  const h=harness({}, {nativeSources:true});await h.api.startAhead(tab,options);
  const old=h.state.queue,stop=old.stop.bind(old);let enter,release;
  const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
  old.stop=async()=>{old.canceled=true;enter();await gate;await stop();};
  h.current=41;const message={page_id:'41',frame_hash:'hash-41',sample:h.frame(41).sample};
  await h.api.retargetAhead(tab,h.state,message);h.state.captureCandidate.at=0;
  const retarget=h.api.retargetAhead(tab,h.state,message);await entered;
  let waiting;
  try{
    waiting=await new Promise(r=>h.api.handleAheadPage(h.state,tab,message,r));
    assert.ok(!waiting.stopped,'A temporary queue shutdown must not stop the reader timer');
    assert.ok(!waiting.image,'The old geometry cannot repaint while rebasing');
  }finally{release();await retarget;await h.state.queue.start();}
  const displayed=await new Promise(r=>h.api.handleAheadPage(h.state,tab,message,r));
  assert.ok(displayed.image);assert.ok(!displayed.stopped);
});

for(const rejects of [false,true])test(`late old-queue responses cannot stop or repaint a newer queue (rejects=${rejects})`,async()=>{
  const h=harness();await h.api.startAhead(tab,options);let complete;
  h.state.queue.view=()=>new Promise((resolve,reject)=>{complete=rejects?reject:resolve;});
  const message={page_id:'1',sample:h.frame(1).sample};
  const pending=new Promise(r=>h.api.handleAheadPage(h.state,tab,message,r));
  h.state.queue={view:async()=>({text:'new queue',job_id:'new',image:'new overlay'})};
  complete(rejects?Error('old session canceled'):{stopped:true,text:'自動翻譯已停止。',image:'stale overlay'});
  const stale=await pending;assert.ok(!stale.stopped);assert.ok(!stale.image);
  const fresh=await new Promise(r=>h.api.handleAheadPage(h.state,tab,message,r));
  assert.equal(fresh.image,'new overlay');
});

test('an explicit stop remains terminal and cannot restart translation',async()=>{
  const h=harness();await h.api.startAhead(tab,options);const state=h.state;
  await h.api.stopAhead(7);const count=h.calls.length;
  const result=await new Promise(r=>h.api.handleAheadPage(state,tab,{page_id:'1',sample:h.frame(1).sample},r));
  assert.equal(result.stopped,true);assert.ok(!h.api.ahead.has(7));assert.equal(h.calls.length,count);
});

test('background preserves legacy local-full metadata and automatically continues five-page native prefetch',async()=>{
  const h=harness({}, {nativeSources:true,capacityFailures:1});
  await h.api.startAhead(tab,{...options,prefetch_count:5,prefetch_parallelism:5});
  assert.equal(h.state.queue.error,'');assert.equal(h.state.queue.ready,6);
  const uploads=h.calls.filter(c=>c.path.endsWith('/pages'));
  assert.equal(uploads.length,6);assert.deepEqual(uploads[0].data,uploads[1].data);
  assert.ok(uploads.every(c=>c.data.native_source));
  assert.ok(!h.calls.some(c=>c.path.endsWith('/cancel')));
});

test('native source atlases travel with foreground and future jobs but never enter session storage',async()=>{
  const h=harness({}, {nativeSources:true});await h.api.startAhead(tab,options);
  const uploads=h.calls.filter(c=>c.path==='/api/jobs'||c.path.endsWith('/pages'));
  assert.equal(uploads.length,3);
  assert.deepEqual(uploads.map(c=>c.data.native_source.image),['native-private-page-1','native-private-page-3','native-private-page-5']);
  assert.ok(h.state.queue.frames.every(f=>!f.native_source));
  assert.ok(!JSON.stringify(h.saved).includes('native-private'));
});

test('Kadocomi uses shared automatic jobs, native source refill and worker restoration',async()=>{
  const book='kadocomi:episode:KC_0000010000000001_E',kadoTab={...tab,url:'https://comic-walker.com/detail/KC_000001_S/episodes/KC_0000010000000001_E?episodeType=first'};
  const h=harness({}, {bookRef:book,nativeSources:true,sparseOverlay:true});
  await h.api.startAhead(kadoTab,{...options,book_ref:book});
  assert.equal(h.state.adapter,'kadocomi');
  const foreground=h.calls.find(c=>c.path==='/api/jobs').data;
  assert.equal(foreground.page_identity.book_ref,book);assert.ok(foreground.native_source);
  h.current=3;await h.state.queue.view({page_id:'3',sample:h.frame(3).sample});await h.state.queue.refilling;await h.state.queue.start();
  assert.deepEqual(h.state.queue.windowPositions,[3,5,7]);
  h.api.ahead.clear();await h.api.restoreAhead(kadoTab);
  assert.ok((await h.state.queue.view({page_id:'3',sample:h.frame(3).sample})).image);
  assert.ok(!JSON.stringify(h.saved).includes('native-private'));
});

test('failure before the reader panel is installed displays a page notice and is retained for the popup',async()=>{
  const h=harness({reader_prefetch:false,bookwalker_prefetch:false});await h.api.startAhead(tab,options);
  assert.ok(h.state.error);assert.equal(h.saved.lastError,h.state.error);
  assert.ok(h.messages.some(({message})=>message.type==='comic:startup-error'&&message.text===h.state.error));
  assert.ok(!h.calls.some(c=>c.path==='/api/jobs'));
});

test('automatic reading fetches sparse overlays for current and prefetched pages',async()=>{
  const h=harness({}, {sparseOverlay:true});await h.api.startAhead(tab,options);
  const current=await h.state.queue.view({page_id:'1',sample:h.frame(1).sample});
  assert.ok(current.image);
  h.current=3;await h.state.queue.start();
  const next=await h.state.queue.view({page_id:'3',sample:h.frame(3).sample});
  assert.ok(next.image);
  assert.ok(h.calls.some(c=>c.path==='/overlay/1'));
  assert.ok(h.calls.some(c=>c.path==='/overlay/3'));
  assert.ok(!h.calls.some(c=>c.path.startsWith('/image/')));
});

test('worker restoration reacquires sparse overlays and retains page-surface metadata',async()=>{
  const h=harness({}, {sparseOverlay:true,nativeSources:true});await h.api.startAhead(tab,options);
  h.api.ahead.clear();const restored=await h.api.restoreAhead(tab);
  const shown=await restored.queue.view({page_id:'1',sample:h.frame(1).sample});
  assert.deepEqual(shown.surface_regions,h.frame(1).surface_regions);
  assert.ok(h.calls.filter(c=>c.path==='/overlay/1').length>=2);
  assert.ok(!h.calls.some(c=>c.path.startsWith('/image/')));
  assert.ok(!JSON.stringify(h.saved).includes('native-private'));
});

test('background wiring automatically refills after a page turn and reuses previous jobs',async()=>{
  const h=harness();await h.api.startAhead(tab,options);const queue=h.state.queue;
  h.current=3;await queue.view({page_id:'3',sample:h.frame(3).sample});await queue.refilling;await queue.start();
  assert.deepEqual(queue.windowPositions,[3,5,7]);
  assert.equal(h.calls.filter(c=>c.path==='/api/jobs').length,1);
  assert.deepEqual(h.calls.filter(c=>c.path.endsWith('/pages')).map(c=>c.data.page_id),['3','5','7']);
  assert.equal(h.calls.find(c=>c.path==='/api/jobs').data.catalogue_id,'catalogue-a');
  assert.equal(h.calls.find(c=>c.path==='/api/prefetch').data.catalogue_epoch,'epoch-a');
  assert.equal(h.calls.find(c=>c.path==='/api/prefetch').data.gpu_epoch,4);
  assert.equal(h.calls.find(c=>c.path==='/api/jobs').data.ocr_model,'nar');
  assert.equal(h.calls.find(c=>c.path==='/api/prefetch').data.ocr_model,'nar');
  assert.equal(h.calls.find(c=>c.path==='/api/jobs').data.page_identity.pages[0].index,1);
  assert.deepEqual(h.calls.filter(c=>c.path.endsWith('/pages')).map(c=>c.data.page_identity.pages[0].index),[3,5,7]);
});

test('manual whole-page BookWalker capture obtains the same identity; selected crops do not',async()=>{
  const h=harness(),ticket={book_context:{ref:book_ref}};
  assert.equal(await h.api.currentStableFrame(tab,ticket,true),null);
  const current=await h.api.currentStableFrame(tab,ticket,false);
  assert.deepEqual(current.page_identity,h.frame(1).page_identity);
  assert.equal(current.rect.width,1280);
});

test('rolling pretranslation snapshots paid choices and preserves them through worker restoration',async()=>{
  const h=harness(),selected={...options,prefetch_count:5,gemini_cache:'explicit',gemini_tier:'priority',prefetch_parallelism:5,memory_tokens:24000};
  await h.api.startAhead(tab,selected);h.api.ahead.clear();await h.api.restoreAhead(tab);
  h.current=3;await h.state.queue.view({page_id:'3',sample:h.frame(3).sample});await h.state.queue.refilling;await h.state.queue.start();
  const current=h.calls.find(c=>c.path==='/api/jobs').data,branch=h.calls.find(c=>c.path==='/api/prefetch').data;
  for(const data of [current,branch]){assert.equal(data.gemini_cache,'explicit');assert.equal(data.gemini_tier,'priority');assert.equal(data.prefetch_parallelism,5);assert.equal(data.memory_tokens,24000);}
  assert.equal(h.state.options.gemini_cache,'explicit');assert.equal(h.state.options.gemini_tier,'priority');
  assert.equal(h.state.payload.prefetch_parallelism,5);assert.equal(h.state.options.prefetch_count,5);
  assert.equal(h.state.payload.memory_tokens,24000);assert.equal(h.state.options.memory_tokens,24000);
});

test('a far jump automatically replaces the old branch and prioritizes the actual current screen',async()=>{
  const h=harness();await h.api.startAhead(tab,options);h.current=41;
  const message={page_id:'41',frame_hash:'hash-41'};
  await h.api.retargetAhead(tab,h.state,message);h.state.captureCandidate.at=0;
  await h.api.retargetAhead(tab,h.state,message);await h.state.queue.start();
  assert.deepEqual(h.state.queue.windowPositions,[41,43,45]);
  assert.equal(h.calls.filter(c=>c.path==='/api/jobs').length,2);
  assert.ok(h.calls.some(c=>c.path==='/api/prefetch/branch-1/cancel'));
  assert.ok(!h.calls.some(c=>c.data?.page_id&&Number(c.data.page_id)>5&&Number(c.data.page_id)<41));
});

test('MV3 restoration keeps only metadata in session RAM and resumes without retranslating completed pages',async()=>{
  const h=harness();await h.api.startAhead(tab,options);
  h.current=3;await h.state.queue.view({page_id:'3',sample:h.frame(3).sample});await h.state.queue.refilling;await h.state.queue.start();
  const before=h.calls.filter(c=>c.path==='/api/jobs'||c.path.endsWith('/pages')).length;
  assert.ok(h.saved['comicAhead-7']);assert.ok(!JSON.stringify(h.saved).includes('data:image'));
  h.api.ahead.clear();const restored=await h.api.restoreAhead(tab);
  assert.equal(restored.queue.session,'branch-1');
  const shown=await restored.queue.view({page_id:'3',sample:h.frame(3).sample});assert.ok(shown.image);
  await restored.queue.refilling;await restored.queue.start();
  assert.equal(h.calls.filter(c=>c.path==='/api/jobs'||c.path.endsWith('/pages')).length,before);
});

test('stopping while a suspended worker is restoring prevents it from restarting translation',async()=>{
  const h=harness();await h.api.startAhead(tab,options);h.api.ahead.clear();
  const release=h.blockJob(),restoring=h.api.restoreAhead(tab);
  for(let i=0;i<8&&!h.state;i++)await Promise.resolve();
  await h.api.stopAhead(7);release();assert.equal(await restoring,null);
  assert.equal(h.api.ahead.has(7),false);assert.equal(h.saved['comicAhead-7'],undefined);
});

test('GPU release stops every tab, removes suspended snapshots and pauses backend once',async()=>{
  const h=harness();await h.api.startAhead(tab,options);const queue=h.state.queue;
  h.saved['comicAhead-11']={version:2};h.api.running.add(9);
  const first=h.api.releaseGpu(),second=h.api.releaseGpu();assert.equal(first,second);
  assert.equal((await first).state,'releasing');
  assert.equal(queue.canceled,true);assert.equal(h.api.ahead.size,0);
  assert.equal(h.saved['comicAhead-7'],undefined);assert.equal(h.saved['comicAhead-11'],undefined);
  assert.equal(h.calls.filter(c=>c.path==='/api/gpu/release').length,1);
  assert.ok(h.messages.some(m=>m.id===9&&m.message.type==='comic:clear'));
  assert.ok(h.messages.some(m=>m.id===11&&m.message.type==='comic:reader:clear'));
});

test('GPU release invalidates a restoration before its first awaited metadata read returns',async()=>{
  const h=harness();await h.api.startAhead(tab,options);h.api.ahead.clear();
  const restoring=h.api.restoreAhead(tab),stopping=h.api.releaseGpu();
  assert.equal(await restoring,null);await stopping;
  assert.equal(h.api.ahead.size,0);assert.equal(h.saved['comicAhead-7'],undefined);
});


test('Vertex rolling jobs and worker snapshots keep connection fields without OAuth credentials',async()=>{
  const h=harness({gemini_backend:'vertex',vertex_project:'test-project',vertex_location:'global',gemini_ready:true,has_gemini_key:false,token:'private-token'});
  await h.api.startAhead(tab,options);h.api.ahead.clear();await h.api.restoreAhead(tab);
  for(const call of h.calls.filter(c=>c.path==='/api/jobs'||c.path==='/api/prefetch')){
    assert.equal(call.data.gemini_backend,'vertex');assert.equal(call.data.vertex_project,'test-project');assert.equal(call.data.vertex_location,'global');
  }
  assert.equal(h.state.payload.gemini_backend,'vertex');assert.ok(!JSON.stringify(h.saved).includes('private-token'));
});


test('joint chapter collects all sources before generation, translates past five frames and restores compact metadata',async()=>{
  const book='kadocomi:episode:KC_0000010000000001_E',kadoTab={...tab,url:'https://comic-walker.com/detail/KC_000001_S/episodes/KC_0000010000000001_E?episodeType=first'};
  const h=harness({chapter_platforms:['kadocomi'],chapter_max_frames:200,chapter_memory_choices:[512,1024,2048,4096]},{bookRef:book,nativeSources:true,sparseOverlay:true,chapterFrames:16});
  h.current=7;
  await h.api.startAhead(kadoTab,{...options,book_ref:book,translation_scope:'chapter',chapter_memory_mib:4096,prefetch_parallelism:5});
  assert.equal(h.calls.find(c=>c.path==='/api/chapters').data.chapter_memory_mib,4096);
  assert.equal(h.state.queue.ready,16,h.state.notice);
  const collected=h.calls.filter(c=>c.path==='/api/chapters/chapter-run/frames');
  assert.equal(collected.length,16);
  assert.ok(collected.every((c,i)=>c.data.position===i+1&&c.data.native_source));
  const understood=h.calls.findIndex(c=>c.path.endsWith('/understand'));
  assert.ok(h.calls.indexOf(collected.at(-1))<understood);
  const submitted=h.calls.filter(c=>c.path.endsWith('/pages'));
  assert.equal(submitted.length,16);
  assert.ok(h.calls.indexOf(submitted[0])>understood);
  assert.ok(submitted.every(c=>c.data.image.startsWith('chapter:')&&!c.data.native_source));
  assert.ok(!h.calls.some(c=>c.path==='/api/jobs'),'No page is committed as foreground before being viewed');
  await h.state.queue.view({page_id:'7',sample:h.frame(7).sample});
  assert.deepEqual(h.state.queue.frames.filter(f=>f.activated).map(f=>f.position),[7]);
  assert.ok(!JSON.stringify(h.saved).includes('native-private'));
  assert.ok(h.saved['comicAhead-7'].queue.frames.every(f=>!f.sample&&!f.sample_b64&&!f.job?.metrics));
  assert.ok(JSON.stringify(h.saved).length<64000,'Chapter snapshots fit even with multiple open readers');
  h.api.ahead.clear();await h.api.restoreAhead(kadoTab);
  assert.ok((await h.state.queue.view({page_id:'16',sample:h.frame(16).sample})).image);
  assert.equal(h.calls.filter(c=>c.path.endsWith('/pages')).length,16,'Restoring a worker does not regenerate translated pages');
  await h.api.stopAhead(7);
  assert.ok(h.calls.some(c=>c.path==='/api/chapters/chapter-run/cancel'));
});
