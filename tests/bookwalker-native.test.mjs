import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../chrome-extension/bookwalker-native.js',import.meta.url),'utf8');
const nativeSource=await readFile(new URL('../chrome-extension/native-source.js',import.meta.url),'utf8');
const cid='11111111-2222-4333-8444-555555555555',book_ref='bookwalker:'+cid;
function harness({fit=false}={}){
  let page=0;const draws=[],loads=[],loaders=[],canvases=[],closes=[];
  class Canvas{
    constructor(){this.width=0;this.height=0;canvases.push(this);}
    getContext(){return {fillRect(){},drawImage(){},set fillStyle(value){}};}
    toDataURL(){return 'data:image/png;base64,c2FtcGxl';}
  }
  const pages=Array.from({length:12},(_,index)=>({index,info:{},n4q(){this.initialized=true;}}));
  const spreads=Array.from({length:6},(_,index)=>({pageIndex:index*2,isDoublePage:true,left:pages[index*2+1],right:pages[index*2]}));
  const content={r8q:spreads,getSpreadIndexByPage(value){return Math.floor(value/2);}};
  const model={get(key){return key==='a2u'?content:key==='viewerPage'?page:undefined;}};
  const book={};const controller={a5U(){return book;},getPageCacheUrl_(b,p){assert.equal(b,book);return p.index;},getPageContentUrl_(b,p){assert.equal(b,book);return 'private-url-'+p.index;}};
  const borrowed={complete:true,width:1448,height:2048,close(){closes.push('borrowed');}};
  class NativeLoader{
    constructor(){loaders.push(this);}
    load(image,url){loads.push(url);image.bitmap={complete:true,width:1448,height:2048,close(){closes.push(url);}};}
    e8Q(){this.stopped=true;}
  }
  const prototype={e1p(canvas,p,image,rect,alignment){draws.push({view:this,canvas,page:p.index,image,rect,alignment,scratch:this.$('canvas.dummy')});
    if(!fit||!rect.width)return rect;
    const scale=Math.min(rect.width/image.width,rect.height/image.height),width=image.width*scale,height=image.height*scale;
    return {x:rect.x+(rect.width-width)*(alignment===1?1:alignment===2?.5:0),y:rect.y+(rect.height-height)/2,width,height};}};
  function Renderer(){}Renderer.prototype=prototype;Renderer.Alignment={LEFT:0,RIGHT:1,CENTER:2};
  const nf={a6G:{a5x:Renderer,a6L:{E9a:{get(key){return key<2?borrowed:null;}}}},a6j:NativeLoader};
  const shared=[new Canvas(),new Canvas()];
  const renderer=Object.assign(Object.create(prototype),{model,a6l:controller,currentScreen:{leftRect:{x:0,y:0,width:1280,height:1239},rightRect:{x:1280,y:0,width:1280,height:1239},centerRect:{x:0,y:0,width:2560,height:1239}},$(selector){return shared;}});
  const timers=[];
  const context=vm.createContext({NFBR:nf,URL,location:{hostname:'viewer.bookwalker.jp',pathname:'/03/30/viewer.html',href:'https://viewer.bookwalker.jp/03/30/viewer.html?cid='+cid},
    document:{createElement(tag){assert.equal(tag,'canvas');return new Canvas();}},Image:class {},$:items=>items,setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){}});
  const original=prototype.e1p;vm.runInContext(nativeSource,context);vm.runInContext(source,context);
  const adapter=context.ComicBookWalkerNative;
  return {adapter,prototype,original,renderer,draws,loads,loaders,closes,shared,canvases,context,timers,set page(value){page=value;},capture(){const c=new Canvas(),rect={x:1};assert.equal(renderer.e1p(c,pages[0],borrowed,rect,0),rect);}};
}
const input={book_ref,position:137,count:1,width:2560,height:1239,background:'white'};

test('native adapter waits for a real render and preserves the original call',async()=>{
  const h=harness();assert.equal(h.adapter.status().ready,false);
  await assert.rejects(h.adapter.prepare(input),/尚未接上閱讀器/);assert.equal(h.loads.length,0);
  h.capture();assert.equal(h.adapter.status().ready,true);assert.equal(h.prototype.e1p,h.original);
  assert.equal(h.draws[0].view,h.renderer);assert.equal(h.draws[0].scratch,h.shared);
});

test('reinjecting after the observation timeout rearms the hook without losing the adapter',()=>{
  const h=harness();h.timers[0].fn();assert.equal(h.prototype.e1p,h.original);
  vm.runInContext(source,h.context);assert.equal(h.context.ComicBookWalkerNative,h.adapter);
  assert.notEqual(h.prototype.e1p,h.original);h.capture();assert.equal(h.adapter.status().ready,true);
  vm.runInContext(source,h.context);assert.equal(h.prototype.e1p,h.original);
});

test('bounded native prefetch uses isolated canvases and native loading without changing page',async()=>{
  const h=harness();h.capture();const result=await h.adapter.prepare(input);
  assert.deepEqual(Array.from(result.frames,f=>f.position),[137,139]);
  assert.deepEqual(Array.from(result.frames[1].source_pages),[3,2]);assert.equal(h.adapter.status().model_page,0);
  assert.deepEqual(h.loads,['private-url-3','private-url-2']);assert.ok(h.loaders.every(l=>l.stopped));
  assert.ok(h.draws.slice(1).every(d=>d.scratch!==h.shared&&d.view!==h.renderer));
  assert.ok(!h.closes.includes('borrowed'));assert.equal(h.closes.length,2);
  assert.ok(!JSON.stringify(result).includes('private-url'));
});

test('invalid range and book are rejected before resource loading; stopping detaches the adapter',async()=>{
  const h=harness();h.capture();
  for(const value of [{...input,count:6},{...input,book_ref:'other'},{...input,width:100000}])await assert.rejects(h.adapter.prepare(value),/參數無效/);
  assert.equal(h.loads.length,0);h.adapter.stop();
  await assert.rejects(h.adapter.prepare(input),/書籍已變更/);assert.equal(h.adapter.status().ready,false);
});

test('rolling refill loads only the missing tail while retaining the complete window page order',async()=>{
  const h=harness();h.capture();
  const result=await h.adapter.prepare({...input,count:3,known_positions:[139,141]});
  assert.deepEqual(Array.from(result.positions),[137,139,141,143]);
  assert.deepEqual(Array.from(result.frames,f=>f.position),[137,143]);
  assert.deepEqual(h.loads,['private-url-7','private-url-6']);
});

test('native identity contains physical page regions independent of image resolution',async()=>{
  const h=harness();h.capture();
  const result=await h.adapter.prepare({...input,count:0});
  assert.equal(result.frames.length,1);assert.equal(h.loads.length,0);
  const id=JSON.parse(JSON.stringify(result.frames[0].page_identity));
  assert.deepEqual(id,{book_ref,pages:[{index:1,bbox:[0,0,.5,1]},{index:0,bbox:[.5,0,1,1]}]});
  h.renderer.currentScreen={leftRect:{x:0,y:0,width:640,height:1239},rightRect:{x:640,y:0,width:640,height:1239},centerRect:{x:0,y:0,width:1280,height:1239}};
  const resized=await h.adapter.prepare({...input,count:0,width:1280,height:1239});
  assert.deepEqual(JSON.parse(JSON.stringify(resized.frames[0].page_identity)),id);
});

test('reloading the extension replaces the older three-screen adapter',()=>{
  const h=harness();h.capture();const old=h.adapter;old.version=2;
  vm.runInContext(source,h.context);
  const next=h.context.ComicBookWalkerNative;
  assert.notEqual(next,old);assert.equal(next.version,4);assert.equal(old.status().ready,false);
  h.capture();assert.equal(next.status().ready,true);
});

test('source-scale pages use the reader restoration and actual paper bounds, not its wider slots',async()=>{
  const h=harness({fit:true});h.capture();
  const frame=(await h.adapter.prepare({...input,count:0,include_native:true})).frames[0];
  assert.equal(h.adapter.status().native_pages,true);
  assert.deepEqual(JSON.parse(JSON.stringify(frame.native_source.pages)),[{index:1,bbox:[0,0,1448,2048]},{index:0,bbox:[1448,0,2896,2048]}]);
  assert.ok(frame.surface_regions[0].bbox[0]>0);
  assert.ok(frame.surface_regions[1].bbox[2]<1);
  const nativeDraws=h.draws.filter(d=>d.rect.width===1448&&d.rect.height===2048);
  assert.equal(nativeDraws.length,2);assert.ok(nativeDraws.every(d=>d.view!==h.renderer&&d.alignment===2));
  assert.equal(h.closes.length,0);
});

test('individual future atlas requests remain relative to the current reader anchor',async()=>{
  const h=harness({fit:true});h.capture();
  const frame=(await h.adapter.prepare({...input,position:141,anchor_position:137,count:0,include_native:true})).frames[0];
  assert.deepEqual(Array.from(frame.source_pages),[5,4]);
  assert.deepEqual(Array.from(frame.native_source.pages,p=>p.index),[5,4]);
  assert.equal(h.adapter.status().model_page,0);
  await assert.rejects(h.adapter.prepare({...input,position:140,anchor_position:137,count:0}),/未能對應/);
});

test('native adapter can prepare the current screen and five subsequent screens',async()=>{
  const h=harness();h.capture();const result=await h.adapter.prepare({...input,count:5});
  assert.deepEqual(Array.from(result.positions),[137,139,141,143,145,147]);
  assert.equal(result.frames.length,6);assert.equal(h.loads.length,10);
  assert.equal(h.adapter.status().model_page,0);assert.equal(h.adapter.status().spreads.length,6);
});
