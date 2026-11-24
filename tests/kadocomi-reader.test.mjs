import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const files=['native-source.js','page-fingerprint.js','readers/registry.js','readers/kadocomi-meta.js','readers/kadocomi.js','readers/kadocomi-image.js','readers/kadocomi-native.js'];
const sources=Object.fromEntries(await Promise.all(files.map(async f=>[f,await readFile(new URL('../chrome-extension/'+f,import.meta.url),'utf8')])));
const work='KC_000001_S',code=n=>'KC_'+String(n).padStart(16,'0')+'_E',chapter=code(100),ref='kadocomi:episode:'+chapter;
const plain=x=>JSON.parse(JSON.stringify(x));
function harness({status=200,host='cdn.comic-walker.com',stale=false,rank=2}={}){
 const calls=[],draws=[],closes=[];
 const entry=(n,episodeNo)=>({code:code(n),id:'synthetic-'+n,title:'第'+episodeNo+'話',subTitle:'測試章節',internal:{episodeNo}});
 const episode=entry(100,rank),detail={work:{id:'synthetic-work',code:work,title:'測試作品',authors:[{name:'測試作者'}]},firstEpisodes:{total:20,result:[entry(900,1)]},latestEpisodes:{total:20,result:[entry(500,20)]}};
 const props={workCode:work,episodeCode:stale?code(999):chapter,dehydratedState:{queries:[
  {queryKey:['/api/contents/details/work',{workCode:work}],state:{data:detail}},
  {queryKey:['/api/contents/details/episode',{workCode:work,episodeCode:chapter}],state:{data:{episode}}}]}};
 const value={expiresAt:new Date(Date.now()+60000).toISOString(),manuscripts:Array.from({length:7},(_,index)=>({page:index+1,width:600,height:800,drmMode:'raw',drmHash:'',drmImageUrl:'https://'+host+'/page/'+index}))};
 class Canvas{constructor(){this.width=0;this.height=0;}getContext(){return {fillRect(){},drawImage:(...args)=>draws.push(args),getImageData:()=>({data:new Uint8ClampedArray(32*48*4).fill(255)})};}toDataURL(){return 'data:image/png;base64,c3ludGhldGlj';}}
 const href='https://comic-walker.com/detail/'+work+'/episodes/'+chapter+'?episodeType=first';
 const env={URL,URLSearchParams,AbortSignal,Uint8Array,Uint8ClampedArray,OffscreenCanvas:Canvas,btoa:s=>Buffer.from(s,'binary').toString('base64'),Blob,location:{href,pathname:new URL(href).pathname,search:'?episodeType=first'},
  document:{querySelector:q=>q==='#__NEXT_DATA__'?{textContent:JSON.stringify({props:{pageProps:props}})}:null,createElement:()=>new Canvas()},
  async fetch(url,options){calls.push({url:String(url),options});if(String(url).startsWith('/api/'))return {ok:status===200,status,json:async()=>value};return {ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer};},
  createImageBitmap:async()=>({width:600,height:800,close(){closes.push(true);}})};
 vm.createContext(env);for(const file of files)vm.runInContext(sources[file],env);
 const groups=[[{index:0,slot:'left'}],[{index:1,slot:'right'},{index:2,slot:'left'}],[{index:3,slot:'right'},{index:4,slot:'left'}],[{index:5,slot:'right'},{index:6,slot:'left'}]];
 const input={book_ref:ref,position:1,count:2,width:1400,height:1000,background:'white',layout:{mode:'spread',groups,image_size:'width:1284'}};
 return {env,calls,draws,closes,props,detail,episode,value,input,adapter:env.ComicKadoNative};
}

test('canonical reader routes and work metadata remain scoped to カドコミ',()=>{
 const h=harness(),r=h.env.ComicReaders,url=h.env.location.href;
 assert.equal(r.match(url).id,'kadocomi');assert.equal(r.reference(url),ref);
 assert.deepEqual(plain(r.context(h.env.document,url)),{title:'測試作品',author:'測試作者',ref:'kadocomi:work:'+work,reader_ref:ref,platform:'kadocomi'});
 for(const bad of [url.replace('https:','http:'),url.replace('comic-walker.com','comic-walker.com.evil.test'),url.replace('https://','https://user:pass@'),url.replace('/episodes/'+chapter,''),url.replace(chapter,'KC_bad_E')])assert.equal(r.match(bad),null);
 h.props.episodeCode=code(999);assert.equal(r.context(h.env.document,url).title,'');
});

test('partial chapter lists use official ordinals including the current middle episode',()=>{
 const h=harness(),meta=h.env.ComicKadoMeta.read(h.env.document,h.env.location.href),order=h.env.ComicKadoMeta.order(meta);
 assert.deepEqual(Array.from(order.chapters),[code(900),code(100),code(500)]);
 assert.deepEqual(plain(order.ordinals),{[code(900)]:1,[code(100)]:2,[code(500)]:20});
 assert.equal(order.titles[chapter].numbering_title,'第2話');assert.equal(order.source,'kadocomi-official-list-v1');
 meta.episode.internal.episodeNo=1;assert.equal(h.env.ComicKadoMeta.order(meta).source,'kadocomi-unavailable-v1');
});

test('SPA catalogue refresh obtains this chapter metadata without using a previous title',async()=>{
 const h=harness(),route=h.env.location.href,props=plain(h.props);h.props.episodeCode=code(999);
 h.env.fetch=async url=>{assert.equal(String(url),new URL(route).pathname+'?episodeType=first');return {ok:true,text:async()=>'<html>synthetic</html>'};};
 h.env.DOMParser=class{parseFromString(){return {querySelector:()=>({textContent:JSON.stringify({props:{pageProps:props}})})};}};
 const result=await h.env.ComicReaders.get('kadocomi').contextAsync(h.env.document,route);
 assert.equal(result.title,'測試作品');assert.equal(result.ref,'kadocomi:work:'+work);
});

test('image restoration matches a synthetic byte vector and raw input without mutating either',()=>{
 const api=harness().env.ComicKadoImage,input=Uint8Array.from([0,1,2,3,4,5,6,7,8,9]);
 assert.deepEqual(Array.from(api.restore(input,'xor','0001020304050607')),[0,0,0,0,0,0,0,0,8,8]);
 assert.deepEqual(Array.from(api.restore(input,'raw','')),Array.from(input));assert.equal(input[3],3);
 for(const [mode,hash] of [['aes','0001020304050607'],['xor','invalid']])assert.throws(()=>api.restore(input,mode,hash),/格式尚未支援/);
});

test('native prefetch retains original pixels, page slots, official order and no resource URLs',async()=>{
 const h=harness(),out=await h.adapter.prepare({...h.input,include_native:true});
 assert.deepEqual(Array.from(out.positions),[1,2,3]);assert.deepEqual(plain(out.frames.map(f=>f.source_pages)),[[0],[1,2],[3,4]]);
 assert.deepEqual(plain(out.frames[1].native_source.pages),[{index:2,bbox:[0,0,600,800]},{index:1,bbox:[600,0,1200,800]}]);
 assert.equal(out.frames[0].page_identity.chapter_order.ordinals[chapter],2);
 assert.equal(out.native.native_pages,true);assert.equal(out.native.loaded_images,5);assert.equal(h.closes.length,5);
 assert.ok(h.draws.filter(args=>args.length===3).length>=5,'Native copying must avoid a resize');
 assert.ok(!JSON.stringify(out).includes('cdn.comic-walker.com'));assert.ok(!JSON.stringify(out).includes('drmHash'));
 assert.equal(h.calls[0].options.credentials,'same-origin');assert.equal(h.calls[1].options.credentials,'omit');
});

test('rolling refill skips known future pages and transports only one requested native atlas',async()=>{
 const h=harness();await h.adapter.prepare(h.input);const before=h.calls.length;
 const out=await h.adapter.prepare({...h.input,position:2,known_positions:[2,3]});
 assert.deepEqual(Array.from(out.positions),[2,3,4]);assert.deepEqual(Array.from(out.frames,f=>f.position),[2,4]);
 assert.equal(h.calls.length-before,2);assert.ok(out.frames.every(f=>f.native_source===undefined));
 const single=await h.adapter.prepare({...h.input,position:4,count:0,include_native:true});
 assert.deepEqual(Array.from(single.frames[0].native_source.pages,p=>p.index),[6,5]);
});

test('single and vertical pages keep one-to-one source identities',async()=>{
 for(const mode of ['single','vertical']){
  const h=harness(),groups=Array.from({length:7},(_,index)=>[{index,slot:'center'}]);
  const out=await h.adapter.prepare({...h.input,include_native:true,layout:{...h.input.layout,mode,groups}});
  assert.deepEqual(plain(out.frames.map(f=>f.source_pages)),[[0],[1],[2]]);
  if(mode==='vertical')assert.deepEqual(plain(out.frames[0].page_identity.pages[0].bbox),[0,0,1,1]);
 }
});

test('unreadable episodes and invalid sources cannot produce page images',async()=>{
 const locked=harness({status:403});await assert.rejects(locked.adapter.prepare(locked.input),/HTTP 403/);assert.equal(locked.calls.length,1);
 const bad=harness({host:'cdn.comic-walker.com.evil.test'});await assert.rejects(bad.adapter.prepare(bad.input),/圖片來源尚未支援/);assert.equal(bad.calls.length,1);
 const h=harness();for(const input of [{...h.input,count:6},{...h.input,book_ref:'kadocomi:episode:'+code(900)},{...h.input,width:99999}])await assert.rejects(h.adapter.prepare(input),/參數無效/);
 assert.equal(h.calls.length,0);
 const layout=plain(h.input.layout);layout.groups[2][0].index=1;
 await assert.rejects(h.adapter.prepare({...h.input,layout}),/未能對應/);
});
