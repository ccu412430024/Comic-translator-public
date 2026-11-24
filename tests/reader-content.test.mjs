import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../chrome-extension/reader-content.js',import.meta.url),'utf8');
const nativeLayer=await readFile(new URL('../chrome-extension/native-layer.js',import.meta.url),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function harness(){
  const sent=[],timers=new Map();let receiver,sequence=0;
  const state={position:1,reads:0,read:null,response:null};
  class Element{
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.style={};this.dataset={};this.isConnected=false;this.hidden=false;}
    append(...nodes){for(const node of nodes){node.parent=this;node.isConnected=true;this.children.push(node);}}
    prepend(node){node.parent=this;node.isConnected=true;this.children.unshift(node);}
    remove(){this.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);}
    attachShadow(){this.shadow=new Element('shadow');return this.shadow;}
    getContext(){return {drawImage:bitmap=>{this.painted=bitmap.position;}};}
  }
  const html=new Element('html');html.isConnected=true;
  const current=()=>({position:state.position,fingerprint:'page-'+state.position,width:400,height:600,rect:{x:100,y:30,width:400,height:600}});
  const frame=position=>({...current(),position,hash:'hash-'+position,image:'source-'+position,sample:Array(96*64*4).fill(position)});
  const env={document:{hidden:false,documentElement:html,fullscreenElement:null,createElement:tag=>new Element(tag)},
    location:{href:'https://reader.test/chapter'},CSSStyleSheet:class{replaceSync(){}},
    ComicReaders:{match:()=>({id:'synthetic'})},ComicReader:{current,reference:()=> 'test:chapter',async frame(){state.reads++;return state.read?state.read():frame(state.position);}},
    ComicFloatingPanel:{create({root}){const label=new Element('p'),actions=new Element('div');root.append(label,actions);return {actions,status(value){label.textContent=value;},refreshMount(){},dispose(){label.remove();actions.remove();}};}},
    setInterval(fn){timers.set(++sequence,fn);return sequence;},clearInterval(id){timers.delete(id);},
    fetch:async value=>({blob:async()=>({position:Number(value.split('-').at(-1))})}),createImageBitmap:async blob=>({...blob,width:400,height:600,close(){}}),
    chrome:{runtime:{id:'test',onMessage:{addListener(fn){receiver=fn;}},async sendMessage(message){sent.push(message);if(message.type==='comic:reader:page')return state.response?state.response(message):{text:'ready-'+message.page_id,job_id:'job-'+message.page_id,...(message.shown==='job-'+message.page_id?{}:{image:'translation-'+message.page_id})};return {ok:true};}}}};
  vm.createContext(env);vm.runInContext(source,env);
  const send=message=>new Promise(resolve=>receiver(message,{id:'test'},resolve));
  const host=()=>html.children.find(n=>n.isConnected),layer=()=>host()?.shadow.children.find(n=>n.tagName==='CANVAS');
  return {state,sent,env,frame,layer,send,host,async start(run='run'){await send({type:'comic:reader:prepare',run_id:run});await send({type:'comic:reader:watch',run_id:run});},async tick(){await [...timers.values()][0]?.();},status:()=>host()?.shadow.children.find(n=>n.tagName==='P')?.textContent};
}
test('completed translations follow successive pages and unchanged pages reuse their frame',async()=>{
  const h=harness();await h.start();await h.tick();assert.equal(h.layer().painted,1);
  const reads=h.state.reads;await h.tick();assert.equal(h.state.reads,reads);
  for(const position of [2,3]){h.state.position=position;await h.tick();assert.equal(h.layer().painted,position);assert.match(h.status(),new RegExp('ready-'+position));}
});

test('a temporary rebase response keeps the page watcher alive until the new overlay arrives',async()=>{
  const h=harness();await h.start();await h.tick();assert.equal(h.layer().painted,1);
  h.state.position=2;h.state.response=()=>({text:'正在重新對應閱讀畫面，自動翻譯會繼續…'});
  await h.tick();assert.equal(h.layer(),undefined);assert.match(h.status(),/重新對應/);
  h.state.response=null;await h.tick();assert.equal(h.layer().painted,2);
  h.state.position=3;await h.tick();assert.equal(h.layer().painted,3);
});

test('automatic overlay maps provider page regions through the current reader viewport',async()=>{
  const h=harness();vm.runInContext(nativeLayer,h.env);
  h.state.response=message=>({text:'native-ready',job_id:'native-'+message.page_id,image:'translation-'+message.page_id,
    metrics:{native_resolution:{policy:'native-pages-v1',pages:[{index:8,bbox:[0,0,400,600]}]}},surface_regions:[{index:8,bbox:[.25,0,.75,1]}]});
  await h.start();await h.tick();
  const layer=h.host().shadow.children.find(n=>n.dataset.nativePages);
  assert.ok(layer);const canvas=layer.children[0];
  assert.equal(canvas.width,400);assert.equal(canvas.height,600);
  assert.equal(canvas.style.left,'200px');assert.equal(canvas.style.top,'30px');assert.equal(canvas.style.width,'200px');
});
test('a stale captured page is never cached under the newly observed page key',async()=>{
  const h=harness();await h.start();await h.tick();h.state.position=2;
  h.state.read=()=>h.frame(1);await h.tick();assert.equal(h.layer(),undefined,'Discard the stale overlay while waiting');
  const before=h.sent.length;h.state.read=null;await h.tick();assert.equal(h.layer().painted,2);
  assert.ok(h.sent.slice(before).some(m=>m.type==='comic:reader:page'&&m.page_id==='2'),'Next probe must recapture, not reuse page one');
});
test('navigation during a capture invalidates its cache and retries the actual current page',async()=>{
  const h=harness();await h.start();const pending=deferred();h.state.read=()=>pending.promise;
  const probe=h.tick();h.state.position=2;pending.resolve(h.frame(1));await probe;
  assert.equal(h.layer(),undefined);h.state.read=null;await h.tick();assert.equal(h.layer().painted,2);
});
test('a delayed background response cannot repaint or replace the status of another page',async()=>{
  const h=harness();await h.start();await h.tick();const response=deferred();h.state.response=()=>response.promise;
  const probe=h.tick();await Promise.resolve();h.state.position=2;
  response.resolve({text:'stale-page-one',job_id:'old-job',image:'translation-1'});await probe;
  assert.notEqual(h.status(),'stale-page-one');assert.equal(h.layer(),undefined);
  h.state.response=null;await h.tick();assert.equal(h.layer().painted,2);
});
test('a failed old run cannot remove the new run or overwrite its status',async()=>{
  const h=harness();await h.start();const pending=deferred();h.state.read=()=>pending.promise;const probe=h.tick();
  h.state.read=null;await h.start('next-run');const host=h.host(),label=h.status();pending.reject(new Error('old capture failed'));await probe;
  assert.equal(h.host(),host);assert.equal(h.status(),label);await h.tick();assert.equal(h.layer().painted,1);
});
