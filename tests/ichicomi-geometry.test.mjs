import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../chrome-extension/readers/ichicomi-reader.js',import.meta.url),'utf8');
function harness(){
  const events={},state={left:80,width:1000,center:580,motion:[],renders:0,clock:0,moveOnce:false,changeOnRender:false};
  const box=(x,y,width,height)=>({x,y,width,height,right:x+width,bottom:y+height});
  const surface={getBoundingClientRect:()=>box(state.left,30,state.width,600),getAnimations:()=>state.motion};
  const image={getBoundingClientRect:()=>box(state.center-400,30,400,600)};
  const ad={getBoundingClientRect:()=>box(state.adLeft??state.center,30,400,600),querySelector:()=>null};
  const node={getBoundingClientRect:()=>image.getBoundingClientRect(),querySelector:()=>image};
  for(const n of [ad,node])n.matches=selector=>selector==='.js-page-area';
  const strip={children:[ad,node],closest:selector=>selector.includes('.js-horizontal-viewer')?surface:null,classList:{contains:()=>true},getAnimations:()=>[]};
  const product={id:'12200000000000000003',pageStructure:{readingDirection:'rtl'}},page={type:'main',index:1,slot:1,span:1};
  const env={document:{querySelector:selector=>selector==='.js-viewer-content'?strip:surface,addEventListener:(type,fn)=>events[type]=fn},
    window:{addEventListener:(type,fn)=>events[type]=fn},innerWidth:1400,innerHeight:900,devicePixelRatio:1,AbortController,Error,Uint8Array,TextEncoder,crypto:webcrypto,
    getComputedStyle:()=>({visibility:'visible'}),Date:{now:()=>state.clock},setTimeout(fn,ms){state.clock+=ms;if(state.moveOnce){state.center+=20;state.moveOnce=false;}fn();},
    ComicIchicomiImage:{product:()=>product,pages:()=>[{type:'other',index:0},page],groups:()=>[[page]],async render(){state.renders++;if(state.changeOnRender)state.center+=30;return {image:'data:image/png;base64,test'};}},
    fetch:async()=>({blob:async()=>({})}),createImageBitmap:async()=>({close(){}}),OffscreenCanvas:class{getContext(){return {drawImage(){},getImageData(){return {data:new Uint8Array(96*64*4)};}};}}};
  vm.createContext(env);vm.runInContext(source,env);return {env,state,events,surface,image,node,reader:env.ComicIchicomiReader};
}
test('an inset reader uses its actual bounds and paper seam instead of the browser center',()=>{
  const h=harness(),frame=h.reader.current();assert.equal(frame.rect.x,80);assert.equal(frame.rect.width,1000);assert.equal(frame.layout.center_ratio,.5);assert.equal(frame.layout.slot_ratio,.4);
  h.state.center=630;assert.equal(h.reader.current().layout.center_ratio,.55,'A stable shifted paper seam is supported');
});
test('frame waits for stable geometry before reading pixels',async()=>{
  const h=harness();h.state.moveOnce=true;const frame=await h.reader.frame();assert.equal(h.state.renders,1);assert.ok(h.state.clock>=250);assert.equal(frame.layout.center_ratio,.52);
});
test('active geometric transitions block capture but decorative opacity animations do not',async()=>{
  const h=harness();h.state.motion=[{playState:'running',effect:{getKeyframes:()=>[{right:'0px'},{right:'100px'}]}}];
  assert.throws(()=>h.reader.current(),/翻頁動畫/);await assert.rejects(h.reader.frame(),/停止拖曳或翻頁/);assert.equal(h.state.renders,0);
  h.state.motion=[{playState:'running',effect:{getKeyframes:()=>[{opacity:0},{opacity:1}]}}];assert.ok(await h.reader.frame());
});
test('a reader drag blocks capture and plugin pointer gestures stay independent',()=>{
  const h=harness(),event={isPrimary:true,button:0,pointerId:5,target:{closest:()=>null},composedPath:()=>[h.surface]};
  h.events.pointerdown(event);assert.throws(()=>h.reader.current(),/翻頁動畫/);h.events.pointerup({pointerId:5});assert.ok(h.reader.current());
  h.events.pointerdown({...event,composedPath:()=>[{dataset:{comicReader:'ichicomi'}},h.surface]});assert.ok(h.reader.current());
});
test('an advertisement with only a sliver of manga gives an explicit page instruction',()=>{
  const h=harness();h.state.center=1430;h.state.adLeft=80;assert.throws(()=>h.reader.current(),/廣告或附加頁/);assert.equal(h.state.renders,0);
});
test('a visible page awaiting its image is distinguished from an advertisement',async()=>{
  const h=harness();h.node.querySelector=()=>null;assert.throws(()=>h.reader.current(),/漫畫圖片載入/);await assert.rejects(h.reader.frame(),/尚未載入完成/);assert.equal(h.state.renders,0);
});
test('a page that moves during image loading is discarded',async()=>{
  const h=harness();h.state.changeOnRender=true;await assert.rejects(h.reader.frame(),/閱讀畫面已變更/);
});
