/* Anonymous live interface check; no translation calls or account actions. */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.COMIC_PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
const option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const url=new URL(option('--url','https://comic-walker.com/'));
if(url.origin!=='https://comic-walker.com'||!/^\/detail\/KC_[0-9]{6}_S\/episodes\/KC_[0-9]{16}_E\/?$/.test(url.pathname))throw Error('Supply a publicly readable カドコミ episode with --url');
const episodeType=url.searchParams.get('episodeType');url.search='';url.hash='';
if(['first','latest'].includes(episodeType))url.searchParams.set('episodeType',episodeType);
const files=['readers/registry.js','readers/kadocomi-meta.js','readers/kadocomi.js','book-context.js','native-source.js','native-layer.js','readers/kadocomi-reader.js','reader-runtime.js','readers/kadocomi-image.js','readers/kadocomi-native.js'];
async function checkOverlay(page){
  // Exercise the real watcher and queue with synthetic translated markers.
  // This replaces only the extension/backend transport in this anonymous tab.
  const queueCode=(await fs.readFile(path.join(root,'chrome-extension/read-ahead.js'),'utf8')).replace(/^import .*?;\r?\n/gm,'').replace('export class ReadAheadQueue','globalThis.ReadAheadQueue=class ReadAheadQueue');
  await page.addScriptTag({content:'function rgbDifference(a,b){if(a.length!==b.length)return Infinity;let sum=0;for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);return sum/(a.length/4*3);}\n'+queueCode});
  await page.evaluate(async()=>{
    const listeners=[],messages=[],roots=[],attach=Element.prototype.attachShadow;
    Element.prototype.attachShadow=function(options){const root=attach.call(this,options);if(this.dataset.comicReader)roots.push({host:this,root});return root;};
    const first=await ComicReader.frame(),input={book_ref:ComicReader.reference(),position:first.position,count:2,width:first.width,height:first.height,layout:first.layout,background:first.background,include_native:true};
    async function samples(prepared){for(const frame of prepared.frames){const bitmap=await createImageBitmap(await(await fetch(frame.image)).blob());try{const c=new OffscreenCanvas(96,64),p=c.getContext('2d');p.drawImage(bitmap,0,0,96,64);frame.sample=Array.from(p.getImageData(0,0,96,64).data);}finally{bitmap.close();}}return prepared;}
    const prepared=await samples(await ComicKadoNative.prepare(input));let sequence=0;
    const queue=new ReadAheadQueue({id:'smoke',book_ref:input.book_ref,frames:prepared.frames,lookAhead:2,options:{prefetch_parallelism:3},
      api:async(path,data)=>path==='/api/prefetch'?{id:'smoke-branch'}:path.endsWith('/activate')||path.endsWith('/cancel')?{ok:true}:{id:'smoke-'+(++sequence),state:'done',source:data.native_source.image,metrics:{native_resolution:{policy:'native-pages-v1',pages:data.native_source.pages}}},
      image:async job=>{const bitmap=await createImageBitmap(await(await fetch(job.source)).blob()),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;bitmap.close();const p=c.getContext('2d');p.fillStyle='#16d454';for(const page of job.metrics.native_resolution.pages)p.fillRect(page.bbox[0],0,32,32);return c.toDataURL();},
      refill:async(position,known_positions)=>samples(await ComicKadoNative.prepare({...input,position,known_positions}))});
    await queue.start();
    Object.assign(globalThis.chrome||=( {}),{runtime:{id:'anonymous-smoke',onMessage:{addListener(fn){listeners.push(fn);}},async sendMessage(message){messages.push(message);return message.type==='comic:reader:page'?queue.view(message):{ok:true};}}});
    globalThis.__overlaySmoke={queue,messages,roots,initial:first.position,send:message=>new Promise(resolve=>listeners.at(-1)(message,{id:'anonymous-smoke'},resolve))};
  });
  for(const file of ['floating-panel.js','reader-content.js'])await page.addScriptTag({content:await fs.readFile(path.join(root,'chrome-extension',file),'utf8')});
  const initial=await page.evaluate(async()=>{await __overlaySmoke.send({type:'comic:reader:prepare',run_id:'smoke'});await __overlaySmoke.send({type:'comic:reader:watch',run_id:'smoke'});return __overlaySmoke.initial;});
  const displays=[];
  try{
    for(let step=0;step<3;step++){
      const position=initial+step;
      await page.waitForFunction(position=>__overlaySmoke.messages.some(m=>m.type==='comic:reader:diagnostic'&&m.phase==='display'&&m.position===position),position,{timeout:25000});
      const result=await page.evaluate(()=>{const root=__overlaySmoke.roots.findLast(item=>item.host.isConnected)?.root,canvas=root?.querySelector('canvas');return {position:__overlaySmoke.queue.current,marker:canvas?Array.from(canvas.getContext('2d').getImageData(8,8,1,1).data):null,status:root?.querySelector('.floating-status')?.textContent};});
      assert.equal(result.position,position);assert.deepEqual(result.marker,[22,212,84,255]);displays.push(result);
      if(step<2){await page.keyboard.press('ArrowLeft');await page.waitForFunction(position=>{try{return ComicReader.current().position===position;}catch{return false;}},position+1,{timeout:10000});}
    }
    return displays;
  }finally{await page.evaluate(async()=>{await __overlaySmoke.send({type:'comic:reader:clear'});await __overlaySmoke.queue.stop();});}
}

const browser=await chromium.launch({headless:true,...(process.env.COMIC_CHROMIUM_PATH?{executablePath:process.env.COMIC_CHROMIUM_PATH}:{channel:'chrome'})});
const output=path.join(root,'outputs/kadocomi-adapter');await fs.mkdir(output,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1410,height:1000},deviceScaleFactor:args.includes('--hidpi')?2:1});
 await page.goto(url.href,{waitUntil:'domcontentloaded'});
 await page.waitForSelector('.splide canvas[mode]');
 for(const file of files)await page.addScriptTag({content:await fs.readFile(path.join(root,'chrome-extension',file),'utf8')});
 async function settled(){
  try{await page.waitForFunction(()=>{try{return ComicReader.current().position>0;}catch{return false;}},null,{timeout:25000});}
  catch(error){
   await fs.writeFile(path.join(output,'failure.html'),await page.content());
   console.log(JSON.stringify(await page.evaluate(()=>{let error;try{ComicReader.current();}catch(e){error=e.message;}return {error,canvases:[...document.querySelectorAll('.splide canvas[mode]')].slice(0,4).map(n=>({mode:n.getAttribute('mode'),parent:n.parentElement.outerHTML.slice(0,250),slide:n.closest('.splide__slide')?.className,rect:JSON.stringify(n.getBoundingClientRect())}))};})));
   throw error;
  }
 }
 async function check(scenario){
  await settled();
  const result=await page.evaluate(async()=>{
   const frame=await ComicReader.frame(),input={book_ref:ComicReader.reference(),position:frame.position,count:2,width:frame.width,height:frame.height,background:frame.background,layout:frame.layout,include_native:true};
   const prepared=await ComicKadoNative.prepare(input);
   const pixels=async image=>{const b=await createImageBitmap(await(await fetch(image)).blob()),c=new OffscreenCanvas(96,64),p=c.getContext('2d');p.drawImage(b,0,0,96,64);b.close();return p.getImageData(0,0,96,64).data;};
   const difference=(a,b)=>a.reduce((sum,v,i)=>sum+(i%4===3?0:Math.abs(v-b[i])),0)/(96*64*3);
   const native=prepared.frames[0].native_source,b=await createImageBitmap(await(await fetch(native.image)).blob());
   const layer=ComicNativeLayer.paint(b,{policy:'native-pages-v1',pages:native.pages},frame.surfaces);b.close();
   globalThis.__kadoSmoke={input,prepared,pixels,difference};
   return {mode:frame.layout.mode,position:frame.position,viewport:[frame.width,frame.height],groups:frame.layout.groups.length,
    source_pages:prepared.frames.map(f=>f.source_pages),positions:prepared.positions,native_pages:prepared.frames.map(f=>f.native_source.pages),
    difference:difference(await pixels(frame.image),await pixels(prepared.frames[0].image)),
    order_source:prepared.frames[0].page_identity.chapter_order.source,official_ordinals:!!prepared.frames[0].page_identity.chapter_order.ordinals,
    surfaces:frame.surfaces,paint:[...layer.children].map(c=>({size:[c.width,c.height],left:c.style.left,top:c.style.top,width:c.style.width,height:c.style.height,clip:c.style.clipPath})),native:prepared.native};
  });
  assert.ok(result.difference<=4.5,'Reader frame must match prepared source');
  assert.equal(result.order_source,'kadocomi-official-list-v1');assert.equal(result.official_ordinals,true);
  await fs.writeFile(path.join(output,scenario+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({scenario,...result}));return result;
 }
 const initial=await check('horizontal');
 if(args.includes('--overlay'))console.log(JSON.stringify({scenario:'automatic-overlay',displays:await checkOverlay(page)}));
 const before=await page.evaluate(()=>ComicReader.current().position);
 await page.keyboard.press('ArrowLeft');
 await page.waitForFunction(position=>{try{return ComicReader.current().position>position;}catch{return false;}},before,{timeout:15000});
 const after=await check('after-turn');assert.equal(after.position,before+1);
 await page.getByRole('button',{name:'全画面',exact:true}).click();await check('fullscreen');
 await page.evaluate(()=>document.fullscreenElement?document.exitFullscreen():null);
 await page.setViewportSize({width:640,height:960});await check('narrow');
 const vertical=page.getByRole('button',{name:'タテ読み',exact:true});
 if(await vertical.count()){await vertical.click();await page.waitForFunction(()=>{try{return ComicReader.current().layout.mode==='vertical';}catch{return false;}},null,{timeout:15000});await check('vertical');}
 await page.screenshot({path:path.join(output,'reader.png')});
}finally{await browser.close();}
