import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const base=new URL('../chrome-extension/',import.meta.url);
const compose=(await readFile(new URL('bookwalker-compose.js',base),'utf8')).replace('"./frame-utils.js"',JSON.stringify(new URL('frame-utils.js',base).href));
const composeUrl='data:text/javascript;base64,'+Buffer.from(compose).toString('base64');
const {plans,pageLayout,rgbDifference}=await import(composeUrl);
const source=(await readFile(new URL('read-ahead.js',base),'utf8')).replace('"./frame-utils.js"',JSON.stringify(composeUrl));
const {ReadAheadQueue}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const sample=()=>Array(96*64*4).fill(0);

function capacityHarness({legacy=false}={}){
  let open=false,release;const gate=new Promise(resolve=>release=resolve),calls=[],accepted=[];
  const frames=Array.from({length:6},(_,i)=>({position:1+i*2,image:'page-'+(1+i*2),native_source:{image:'native-'+i},sample:sample()}));
  const queue=new ReadAheadQueue({id:'capacity',book_ref:'book',options:{prefetch_parallelism:5},frames,
    delay:async()=>gate,
    api:async(path,data)=>{
      calls.push({path,data});if(path==='/api/prefetch')return {id:'capacity'};
      if(path.endsWith('/activate')||path.endsWith('/cancel'))return {};
      if(path.endsWith('/pages')&&!open)throw legacy?Object.assign(Error('目前已有五張圖片等待處理，請稍後再試'),{status:400}):Object.assign(Error('本機翻譯工作已滿'),{code:'reader_queue_full',retryable:true,status:429,retry_after_ms:1000});
      const id='job-'+(data.page_id||'1');accepted.push(id);return {id,state:'done',metrics:{}};
    },image:async job=>'translated-'+job.id});
  const until=async predicate=>{for(let i=0;i<60;i++){if(predicate())return;await new Promise(r=>setImmediate(r));}assert.fail('capacity condition did not become ready');};
  return {queue,calls,accepted,until,open(){open=true;release();}};
}

for(const legacy of [false,true])test(`local capacity waits and resumes five-page prefetch, preserving native pixels (legacy=${legacy})`,async()=>{
  const h=capacityHarness({legacy}),processing=h.queue.start();
  await h.until(()=>h.queue.frames.some(f=>f.waitingForSlot));
  const shown=await h.queue.view({page_id:'1',sample:sample()});
  assert.match(shown.text,/等待本機工作空位/);assert.ok(shown.image);assert.equal(h.queue.error,'');
  assert.ok(h.queue.frames[1].native_source,'A rejected upload must retain its original source');
  h.open();await processing;
  assert.equal(h.queue.ready,6);assert.equal(h.queue.error,'');
  assert.equal(new Set(h.accepted).size,6);assert.equal(h.accepted.length,6);
  assert.ok(!h.calls.some(c=>c.path.endsWith('/cancel')));
  const retries=h.calls.filter(c=>c.path.endsWith('/pages')&&c.data.page_id==='3');
  assert.equal(retries.length,2);assert.equal(retries[0].data.native_source.image,retries[1].data.native_source.image);
});

test('stop while waiting for a local slot cannot submit a late job',async()=>{
  const h=capacityHarness(),processing=h.queue.start();
  await h.until(()=>h.queue.frames.some(f=>f.waitingForSlot));
  const count=h.calls.filter(c=>c.path.endsWith('/pages')).length;
  await h.queue.stop();h.open();await processing;
  assert.equal(h.calls.filter(c=>c.path.endsWith('/pages')).length,count);
  assert.deepEqual(h.accepted,['job-1']);assert.ok(h.queue.frames.every(f=>!f.translated));
});

test('provider quota errors are not retried as local slot contention',async()=>{
  let attempts=0,delays=0;
  const queue=new ReadAheadQueue({id:'quota',book_ref:'book',options:{},frames:[{position:1,image:'page',sample:sample()}],
    api:async()=>{attempts++;throw Object.assign(Error('Vertex HTTP 429 quota'),{status:429,retryable:true,code:'provider_quota'});},
    delay:async()=>{delays++;},image:async()=>''});
  await queue.start();assert.equal(attempts,1);assert.equal(delays,0);assert.match(queue.error,/429/);
});

test('a restored unsubmitted page reacquires native pixels before resuming',async()=>{
  const uploads=[];
  const frames=[{position:1,sample:sample(),foreground:true,activated:true,job:{id:'old',state:'done',metrics:{}},translated:'shown'},
    {position:3,sample:sample(),foreground:false,waitingForSlot:true}];
  const queue=new ReadAheadQueue({id:'restore',book_ref:'book',frames,options:{},
    api:async(path,data)=>{uploads.push({path,data});return {id:'new',state:'done',metrics:{}};},image:async()=> 'new overlay',
    refill:async()=>({positions:[1,3],frames:[{position:3,sample:sample(),image:'viewport png',native_source:{image:'original png'}}]})});
  queue.restore({origin:1,current:1,session:'branch',windowPositions:[1,3],lookAhead:1},frames);
  await queue.view({page_id:'1',sample:sample()});await queue.refilling;await queue.start();
  assert.equal(uploads.length,1);assert.equal(uploads[0].data.native_source.image,'original png');
  assert.equal(queue.frames[0].job.id,'old');assert.equal(queue.ready,2);
});

test('native content validation reuses an overlay across display changes and refuses a wrong physical page',async()=>{
  const h=harness();await h.queue.start();
  const frame=h.queue.frames[0],paper={index:137,width:1284,height:1844,rgba:Buffer.alloc(32*48*4,120).toString('base64')};
  Object.assign(frame,{native_pages:true,page_fingerprints:[paper],width:1000,height:700});
  const count=h.calls.length;
  const result=await h.queue.view({page_id:'137',width:2541,height:1064,sample:Array(96*64*4).fill(240),native_pages:true,page_fingerprints:[paper]});
  assert.ok(result.image);assert.ok(!result.needs_capture);assert.equal(h.calls.length,count);
  const wrong=await h.queue.view({page_id:'137',sample:frame.sample,native_pages:true,page_fingerprints:[{...paper,index:139}]});
  assert.equal(wrong.needs_capture,true);assert.ok(!wrong.image);
  h.queue.merge({positions:[137,139,141],frames:[{...frame,width:2541,height:1064,sample:Array(96*64*4).fill(240)}]});
  assert.equal(h.queue.frames[0].job.id,frame.job.id);assert.equal(h.queue.frames[0].width,2541);
});

test('spread candidates include both directions and single page; layout preserves aspect ratio',()=>{
  const candidates=plans(137,new Map([135,136,137,138].map(n=>[n,{}])));
  assert.ok(candidates.some(p=>p.pages.join(',')==='137,136'&&p.step===2));
  assert.ok(candidates.some(p=>p.pages.join(',')==='136,137'));
  assert.ok(candidates.some(p=>p.pages.join(',')==='137'&&p.step===1));
  const layout=pageLayout(1000,600,[{width:200,height:400},{width:200,height:400}]);
  assert.deepEqual(layout,[{x:200,y:0,width:300,height:600},{x:500,y:0,width:300,height:600}]);
  assert.equal(rgbDifference([1,2,3,0],[1,2,3,255]),0);
});

function harness(){
  const calls=[],frames=[137,139,141].map(position=>({position,image:'source-'+position,sample:sample()}));
  const api=async(path,data)=>{calls.push({path,data});if(path==='/api/prefetch')return {id:'branch'};return {id:'job-'+(data?.page_id||'137'),state:'done',metrics:{}};};
  const queue=new ReadAheadQueue({id:'run',book_ref:'book',options:{work_id:'work',model:'gemini-test'},frames,api,image:async job=>'translated-'+job.id});
  return {queue,calls,frames};
}

test('pending native page pixels are omitted from queue snapshots and sent only with their own page',async()=>{
  const h=harness();for(const frame of h.queue.frames)frame.native_source={image:'private-native-'+frame.position,pages:[]};
  assert.ok(!JSON.stringify(h.queue.snapshot()).includes('private-native'));
  await h.queue.start();
  assert.equal(h.calls.filter(c=>c.data?.native_source).length,h.frames.length);
  assert.ok(h.queue.frames.every(f=>!f.native_source));
});

test('current page is translated first and future pages stay staged until actually viewed',async()=>{
  const h=harness();await h.queue.start();
  assert.deepEqual(h.calls.map(c=>c.path),['/api/jobs','/api/prefetch','/api/prefetch/branch/pages','/api/prefetch/branch/pages']);
  assert.equal(h.calls[0].data.work_id,'work');assert.equal(h.calls[1].data.model,'gemini-test');
  assert.ok(h.frames.every(f=>!f.image));
  const first=await h.queue.view({page_id:'137',sample:sample()});assert.ok(first.image);
  assert.equal(h.calls.filter(c=>c.path.endsWith('activate')).length,0);
  const second=await h.queue.view({page_id:'139',sample:sample()});assert.equal(second.image,'translated-job-139');
  assert.equal(h.calls.filter(c=>c.path.endsWith('activate')).length,1);
  assert.equal((await h.queue.view({page_id:'139',sample:sample(),shown:second.job_id})).image,undefined);
  assert.equal(h.calls.filter(c=>c.path.endsWith('activate')).length,1);
});

test('changed artwork and out-of-range page never receive a cached translation or activate memory',async()=>{
  const h=harness();await h.queue.start();
  assert.equal((await h.queue.view({page_id:'139',sample:Array(96*64*4).fill(255)})).image,undefined);
  assert.equal((await h.queue.view({page_id:'143',sample:sample()})).image,undefined);
  assert.equal(h.calls.filter(c=>c.path.endsWith('activate')).length,0);
});

test('stop cancels the branch and releases image data',async()=>{
  const h=harness();await h.queue.start();await h.queue.stop();
  assert.ok(h.calls.some(c=>c.path==='/api/prefetch/branch/cancel'));
  assert.ok(h.frames.every(f=>!f.image&&!f.translated));
  assert.equal((await h.queue.view({page_id:'139',sample:sample()})).stopped,true);
});

test('layout changes discard incompatible rendered history and translate the new geometry',async()=>{
  const h=harness();await h.queue.start();
  const frames=h.frames.map(f=>({...f,width:1280,image:'new-layout',translated:undefined,job:undefined}));
  const queue=new ReadAheadQueue({id:'new',book_ref:'book',options:{},frames,history:h.queue.history(),api:async()=>({id:'new-job',state:'done'}),image:async()=> 'new-result'});
  assert.equal(queue.frames[0].width,1280);
  assert.equal(queue.frames[0].historical,undefined);
  await queue.start();assert.equal(queue.frames[0].translated,'new-result');
});

function rollingHarness(count=3){
  const calls=[],refills=[],make=position=>({position,width:2560,height:1239,image:'source-'+position,sample:sample()});
  const api=async(path,data)=>{calls.push({path,data});if(path==='/api/prefetch')return {id:'rolling'};return {id:'job-'+(data?.page_id||'1'),state:'done',metrics:{}};};
  const queue=new ReadAheadQueue({id:'auto',book_ref:'book',options:{work_id:'work'},lookAhead:count,
    frames:Array.from({length:count+1},(_,i)=>make(1+i*2)),api,image:async job=>'translated-'+job.id,
    refill:async(position,known)=>{refills.push(position);const positions=Array.from({length:count+1},(_,i)=>position+i*2);return {positions,frames:positions.filter(p=>p===position||!known.includes(p)).map(make)};}});
  return {queue,calls,refills,make};
}

for(const count of [1,2,3,4,5])test(`automatic lookahead ${count} follows the current page without duplicate translations`,async()=>{
  const h=rollingHarness(count);await h.queue.start();
  assert.equal(h.calls.filter(c=>c.path.endsWith('/pages')||c.path==='/api/jobs').length,count+1);
  for(let position=3;position<=25;position+=2){
    const shown=await h.queue.view({page_id:String(position),sample:sample()});assert.ok(shown.image);
    await h.queue.refilling;await h.queue.start();
    assert.equal(h.queue.windowPositions[0],position);
    assert.equal(h.queue.windowPositions.length,count+1);
    assert.ok(h.queue.windowPositions.every(p=>h.queue.frames.find(f=>f.position===p)?.translated));
    assert.ok(h.queue.frames.length<=10);assert.ok(h.queue.pending()<=count);
    const before=h.calls.length;await h.queue.view({page_id:String(position),sample:sample(),shown:shown.job_id});await h.queue.refilling;
    assert.equal(h.calls.length,before);
  }
  assert.equal(h.calls.filter(c=>c.path==='/api/prefetch').length,1);
  const pages=h.calls.filter(c=>c.path.endsWith('/pages')).map(c=>c.data.page_id);
  assert.equal(new Set(pages).size,pages.length);
  const jobs=h.calls.filter(c=>c.path.endsWith('/pages')).length;
  const back=await h.queue.view({page_id:'23',sample:sample()});assert.ok(back.image);
  await h.queue.refilling;await h.queue.start();assert.equal(h.calls.filter(c=>c.path.endsWith('/pages')).length,jobs);
});

test('a stale refill is discarded and the next visible page requests its own window',async()=>{
  const h=rollingHarness();await h.queue.start();let release;
  h.queue.refill=()=>new Promise(resolve=>{release=resolve;});
  await h.queue.view({page_id:'3',sample:sample()});await Promise.resolve();
  await h.queue.view({page_id:'5',sample:sample()});
  release({positions:[3,5,7,9],frames:[h.make(9)]});await h.queue.refilling;
  assert.ok(!h.queue.frames.some(f=>f.position===9));
  let requested;
  h.queue.refill=async position=>{requested=position;return {positions:[5,7,9,11],frames:[h.make(9),h.make(11)]};};
  await h.queue.view({page_id:'5',sample:sample()});await h.queue.refilling;await h.queue.start();
  assert.equal(requested,5);assert.equal(h.queue.frames.at(-1).position,11);
});

test('stopping during a refill or image retrieval cannot restart background translation',async()=>{
  const h=rollingHarness();await h.queue.start();let release;
  h.queue.refill=()=>new Promise(resolve=>{release=resolve;});
  await h.queue.view({page_id:'3',sample:sample()});await Promise.resolve();
  await h.queue.stop();const before=h.calls.length;
  release({positions:[3,5,7,9],frames:[h.make(9)]});await h.queue.refilling;
  assert.equal(h.calls.length,before);assert.ok(!h.queue.frames.some(f=>f.translated));
  const other=rollingHarness(1);let releaseImage;
  other.queue.image=()=>new Promise(resolve=>{releaseImage=resolve;});
  const processing=other.queue.start();for(let i=0;i<5&&!releaseImage;i++)await Promise.resolve();
  await other.queue.stop();releaseImage('translated');await processing;
  assert.ok(other.queue.frames.every(f=>!f.translated&&!f.image));
});

function parallelHarness(limit=3){
  const calls=[],gates=new Map(),completed=[];
  const finish=(page,state='done')=>gates.get(page).resolve({id:'job-'+page,state,metrics:{},error:state==='error'?'Gemini HTTP 429':''});
  const api=async(path,data)=>{
    calls.push({path,data});
    if(path==='/api/jobs')return {id:'job-1',state:'done',metrics:{}};
    if(path==='/api/prefetch')return {id:'parallel',parallelism:limit};
    if(path.endsWith('/pages')){
      const page=Number(data.page_id);let resolve;
      const promise=new Promise(done=>resolve=done);gates.set(page,{promise,resolve});
      return {id:'job-'+page,state:'running',metrics:{}};
    }
    if(path==='/api/prefetch/parallel/cancel'){for(const [page] of gates)finish(page,'canceled');return {};}
    if(path.endsWith('/activate'))return {};
    if(path.endsWith('/cancel')){const page=Number(path.match(/job-(\d+)/)[1]);finish(page,'canceled');return {};}
    if(path.startsWith('/api/jobs/'))return gates.get(Number(path.match(/job-(\d+)/)[1])).promise;
    throw new Error('unexpected path '+path);
  };
  const queue=new ReadAheadQueue({id:'parallel',book_ref:'book',options:{prefetch_parallelism:limit},
    frames:Array.from({length:Math.max(3,limit)+1},(_,i)=>1+i*2).map(position=>({position,image:'page-'+position,sample:sample()})),api,delay:async()=>{},
    image:async job=>{completed.push(job.id);return 'image-'+job.id;}});
  const until=async predicate=>{for(let i=0;i<60;i++){if(predicate())return;await new Promise(resolve=>setImmediate(resolve));}assert.fail('queue condition did not become ready');};
  return {queue,calls,gates,finish,completed,until};
}

test('three future screens submit before any completes and out-of-order images wait only to activate memory',async()=>{
  const h=parallelHarness(3),processing=h.queue.start();await h.until(()=>h.gates.size===3);
  assert.deepEqual(h.calls.filter(c=>c.path.endsWith('/pages')).map(c=>c.data.page_id),['3','5','7']);
  assert.equal(h.queue.frames[0].translated,'image-job-1');
  h.finish(5);await h.until(()=>h.queue.frames.find(f=>f.position===5).translated);
  const early=await h.queue.view({page_id:'5',sample:sample()});
  assert.equal(early.image,'image-job-5');assert.match(early.text,/等待前頁記憶/);
  assert.equal(h.calls.filter(c=>c.path.endsWith('/activate')).length,0);
  h.finish(3);await h.until(()=>h.queue.frames.find(f=>f.position===3).translated);
  const ready=await h.queue.view({page_id:'5',sample:sample(),shown:early.job_id});
  assert.ok(!ready.stopped);assert.equal(h.calls.filter(c=>c.path.endsWith('/activate')).length,1);
  h.finish(7);await processing;assert.ok(h.queue.frames.every(f=>f.translated));
});

test('parallelism two fills the next slot while another earlier request is still running',async()=>{
  const h=parallelHarness(2),processing=h.queue.start();await h.until(()=>h.gates.size===2);
  assert.equal(h.gates.has(7),false);h.finish(5);await h.until(()=>h.gates.has(7));
  assert.equal(h.queue.frames.find(f=>f.position===3).job.state,'running');
  h.finish(3);h.finish(7);await processing;assert.equal(h.queue.ready,4);
});

test('stopping cancels all concurrent requests and late results cannot show translated images',async()=>{
  const h=parallelHarness(3),processing=h.queue.start();await h.until(()=>h.gates.size===3);
  await h.queue.stop();await processing;
  assert.ok(h.calls.some(c=>c.path==='/api/prefetch/parallel/cancel'));
  assert.equal(h.calls.filter(c=>/\/api\/jobs\/job-(3|5|7)\/cancel$/.test(c.path)).length,3);
  assert.ok(h.queue.frames.every(f=>!f.translated&&!f.image));
  assert.equal(h.calls.filter(c=>c.path.endsWith('/activate')).length,0);
});

test('a concurrent quota failure stops the branch and cancels other requests without automatic retries',async()=>{
  const h=parallelHarness(3),processing=h.queue.start();await h.until(()=>h.gates.size===3);
  h.finish(5,'error');await processing;
  assert.match(h.queue.error,/429/);assert.ok(h.calls.some(c=>c.path.endsWith('/parallel/cancel')));
  assert.equal(h.calls.filter(c=>c.path.endsWith('/pages')).length,3);
  assert.ok(h.queue.frames.slice(1).every(f=>!f.translated));
});

test('visible translated page reports a future-page retry without stopping the queue',async()=>{
  const h=harness();await h.queue.start();
  const future=h.queue.frames.find(f=>f.position===139);
  future.job={...future.job,state:'running',stage:'retry',message:'Gemini 暫時不可用（503），正在立即重試（1／3）'};
  const shown=await h.queue.view({page_id:'137',sample:sample()});
  assert.match(shown.text,/後頁：Gemini/);assert.match(shown.text,/立即重試/);assert.ok(!shown.stopped);
  assert.equal(h.queue.error,'');
});

test('five future screens are all submitted before the first result completes',async()=>{
  const h=parallelHarness(5),processing=h.queue.start();await h.until(()=>h.gates.size===5);
  assert.deepEqual(h.calls.filter(c=>c.path.endsWith('/pages')).map(c=>c.data.page_id),['3','5','7','9','11']);
  for(const page of [11,9,7,5,3])h.finish(page);
  await processing;assert.equal(h.queue.ready,6);assert.equal(h.queue.pending(),5);
  assert.match(h.queue.status(),/5\/5/);
});
