import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const files=await Promise.all(['native-source.js','native-layer.js'].map(f=>readFile(new URL('../chrome-extension/'+f,import.meta.url),'utf8')));
function environment(){
 const canvases=[];
 class Element{
  constructor(tag){this.tag=tag;this.width=300;this.height=150;this.style={};this.dataset={};this.children=[];this.draws=[];}
  append(n){this.children.push(n);}
  getContext(){return {fillRect(){},drawImage:(...args)=>this.draws.push(args)};}
  toDataURL(){return 'data:image/png;base64,test';}
 }
 const env={document:{createElement(tag){const e=new Element(tag);if(tag==='canvas')canvases.push(e);return e;}}};
 vm.createContext(env);files.forEach(s=>vm.runInContext(s,env));return {env,canvases};
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('native page packing copies source pixels without resizing and retains original page IDs',()=>{
 const h=environment(),a={width:1440,height:2048},b={width:1440,height:2048};
 const source=h.env.ComicNativeSource.pack([{index:9,image:a},{index:8,image:b}]);
 assert.deepEqual(h.canvases[0].draws,[[a,0,0],[b,1440,0]]);
 assert.deepEqual(plain(source.pages),[{index:9,bbox:[0,0,1440,2048]},{index:8,bbox:[1440,0,2880,2048]}]);
});
test('painting crops each native page 1:1 and uses its actual fractional reader rect',()=>{
 const h=environment(),bitmap={width:2880,height:2048};
 const metadata={policy:'native-pages-v1',pages:[{index:9,bbox:[0,0,1440,2048]},{index:8,bbox:[1440,0,2880,2048]}]};
 const surfaces=[{index:8,rect:{x:700.25,y:10.5,width:703.75,height:1000}},{index:9,rect:{x:-3.5,y:10.5,width:703.75,height:1000}}];
 const layer=h.env.ComicNativeLayer.paint(bitmap,metadata,surfaces);
 assert.equal(layer.children.length,2);
 assert.deepEqual(h.canvases[0].draws[0],[bitmap,0,0,1440,2048,0,0,1440,2048]);
 assert.deepEqual(h.canvases[1].draws[0],[bitmap,1440,0,1440,2048,0,0,1440,2048]);
 assert.equal(h.canvases[0].width,1440);assert.equal(h.canvases[0].height,2048);
 assert.equal(h.canvases[0].style.left,'-3.5px');assert.equal(h.canvases[1].style.height,'1000px');
 assert.throws(()=>h.env.ComicNativeLayer.paint(bitmap,metadata,[]),/未能|無法/);
});
test('oversized native atlases are rejected instead of silently downsizing the source',()=>{
 const h=environment();assert.throws(()=>h.env.ComicNativeSource.pack([{index:0,image:{width:6000,height:6000}}]),/單頁/);
 assert.equal(h.env.ComicNativeLayer.paint({},undefined,undefined),null);
});

test('viewport regions retain fractional paper geometry and clip overflow without resizing native pixels',()=>{
 const h=environment(),api=h.env.ComicNativeLayer,viewport={x:20.25,y:31.5,width:1000.5,height:700.25};
 const surfaces=api.fromRegions([{index:8,bbox:[-.1,0,.5,1]}],viewport);
 assert.equal(surfaces[0].rect.x,-79.80000000000001);
 assert.equal(surfaces[0].rect.width,600.3);
 const metadata={policy:'native-pages-v1',pages:[{index:8,bbox:[0,0,1440,2048]}]};
 const layer=api.paint({width:1440,height:2048},metadata,surfaces);
 assert.equal(layer.children[0].width,1440);assert.equal(layer.children[0].height,2048);
 assert.match(layer.children[0].style.clipPath,/100\.05/);
 assert.equal(api.fromRegions(undefined,viewport),undefined);
 assert.throws(()=>api.fromRegions([{index:8,bbox:[0,0,0,1]}],viewport),/位置無效/);
});
