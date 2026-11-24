/* Optional anonymous live verification. Supply a publicly readable episode URL.
 * COMIC_PLAYWRIGHT_PATH may point to playwright-core; COMIC_CHROMIUM_PATH optional.
 * No local backend, saved browser profile, account actions or translation calls.
 * --overlay also checks three automatic page overlays with synthetic markers.
 */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.COMIC_PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
const option=(key,fallback)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
const url=new URL(option('--url','https://ichicomi.com/'));
if(url.origin!=='https://ichicomi.com'||!/^\/episode\/[1-9]\d{0,19}\/?$/.test(url.pathname))throw Error('Supply --url with a publicly readable ichicomi episode URL');
url.search='';url.hash='';
const count=Number(option('--count','5')),screens=Number(option('--screens','3'));
if(!Number.isInteger(count)||count<1||count>5||!Number.isInteger(screens)||screens<1||screens>3)throw Error('Use --count 1–5 and --screens 1–3');
const files=['readers/registry.js','readers/ichicomi.js','book-context.js','readers/ichicomi-image.js','readers/ichicomi-reader.js','reader-runtime.js','readers/ichicomi-order.js','readers/ichicomi-native.js'];
const output=path.join(root,'outputs/ichicomi-adapter');await fs.mkdir(output,{recursive:true});
async function checkOverlay(page){
  // Exercise the real watcher and queue with synthetic translated markers.
  // This replaces only the extension/backend transport in this anonymous tab.
  const queueCode=(await fs.readFile(path.join(root,'chrome-extension/read-ahead.js'),'utf8')).replace(/^import .*?;\r?\n/gm,'').replace('export class ReadAheadQueue','globalThis.ReadAheadQueue=class ReadAheadQueue');
  await page.addScriptTag({content:'function rgbDifference(a,b){if(a.length!==b.length)return Infinity;let sum=0;for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);return sum/(a.length/4*3);}\n'+queueCode});
  await page.evaluate(async()=>{
    const listeners=[],messages=[],roots=[],attach=Element.prototype.attachShadow;
    Element.prototype.attachShadow=function(options){const root=attach.call(this,options);if(this.dataset.comicReader)roots.push({host:this,root});return root;};
    const first=await ComicReader.frame(),input={book_ref:ComicReader.reference(),position:first.position,count:2,width:first.width,height:first.height,layout:first.layout,background:first.background};
    async function samples(prepared){for(const frame of prepared.frames){const bitmap=await createImageBitmap(await(await fetch(frame.image)).blob());try{const c=new OffscreenCanvas(96,64),p=c.getContext('2d');p.drawImage(bitmap,0,0,96,64);frame.sample=Array.from(p.getImageData(0,0,96,64).data);}finally{bitmap.close();}}return prepared;}
    const prepared=await samples(await ComicIchicomiNative.prepare(input));let sequence=0;
    const queue=new ReadAheadQueue({id:'smoke',book_ref:input.book_ref,frames:prepared.frames,lookAhead:2,options:{prefetch_parallelism:3},
      api:async(path,data)=>path==='/api/prefetch'?{id:'smoke-branch'}:path.endsWith('/activate')||path.endsWith('/cancel')?{ok:true}:{id:'smoke-'+(++sequence),state:'done',source:data.image,metrics:{}},
      image:async job=>{const bitmap=await createImageBitmap(await(await fetch(job.source)).blob()),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const p=c.getContext('2d');p.drawImage(bitmap,0,0);bitmap.close();p.fillStyle='#16d454';p.fillRect(0,0,32,32);return c.toDataURL();},
      refill:async(position,known_positions)=>samples(await ComicIchicomiNative.prepare({...input,position,known_positions}))});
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
async function check(browser,mode){
  const context=await browser.newContext({viewport:{width:mode==='single'?700:1400,height:1000},deviceScaleFactor:mode==='hidpi'?2:1});
  try{
    const page=await context.newPage();
    await page.goto(url.href,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('canvas.js-page-image')?.width>1,null,{timeout:45000});
    for(const file of files)await page.addScriptTag({content:await fs.readFile(path.join(root,'chrome-extension',file),'utf8')});
    if(mode==='offset')await page.addStyleTag({content:'.js-viewer{transform:translateX(17px);transform-origin:0 0}'});
    if(mode==='scaled')await page.addStyleTag({content:'.js-viewer{transform:scale(.85);transform-origin:0 0}'});
    if(mode==='fullscreen')await page.locator('.js-viewer-btn-start-fullscreen').first().click({force:true});
    await page.waitForTimeout(1500);
    // A narrow reader opens on the advertisement screen preceding page one.
    // Only this test navigates; production adapters never turn pages.
    if(mode==='single'){
      const ready=await page.evaluate(()=>{try{ComicReader.current();return true;}catch{return false;}});
      if(!ready){await page.keyboard.press('ArrowLeft');await page.waitForTimeout(1000);}
    }
    const start=await page.evaluate(async count=>{
      const frame=await ComicReader.frame(),input={book_ref:ComicReader.reference(),position:frame.position,count,width:frame.width,height:frame.height,background:frame.background,layout:frame.layout};
      const prepared=await ComicIchicomiNative.prepare(input);globalThis.__ichicomiSmoke={input,prepared};
      return {context:ComicBookContext.read(document,location.href),position:frame.position,layout:frame.layout,width:frame.width,height:frame.height,
        positions:prepared.positions,source_pages:prepared.frames.map(f=>f.source_pages),order:prepared.frames[0].page_identity.chapter_order,native:prepared.native};
    },count);
    assert.equal(start.context.platform,'ichicomi');assert.match(start.context.ref,/^ichicomi:work:/);
    assert.equal(start.order.source,'ichicomi-official-list-v1');assert.ok(start.order.chapters.includes(url.pathname.split('/').at(-1)));
    const turns=[];
    for(let turn=0;turn<screens;turn++){
      const screenshot=await page.screenshot({animations:'disabled',timeout:15000});
      const result=await page.evaluate(async screenshot=>{
        const current=await ComicReader.frame(),state=ComicIchicomiReader.current(),s=__ichicomiSmoke,target=s.prepared.frames.find(f=>f.position===current.position);
        if(!target)return {position:current.position,matched:false};
        globalThis.__ichicomiSmokeLast={current:current.image,target:target.image};
        const a=await createImageBitmap(await(await fetch('data:image/png;base64,'+screenshot)).blob()),b=await createImageBitmap(await(await fetch(current.image)).blob()),c=await createImageBitmap(await(await fetch(target.image)).blob());
        // Compare low-pass content independently from the precise DOM edge
        // check below. Manga halftones otherwise alias during CSS scaling.
        // CPU readback also avoids Chromium's bitmap GPU resize-cache variance.
        const sample=(image,x,y,w,h)=>{const canvas=new OffscreenCanvas(48,32),pen=canvas.getContext('2d',{willReadFrequently:true});pen.imageSmoothingQuality='high';pen.drawImage(image,x,y,w,h,0,0,48,32);return pen.getImageData(0,0,48,32).data;};
        const difference=(x,y)=>x.reduce((total,v,i)=>total+(i%4===3?0:Math.abs(v-y[i])),0)/(48*32*3);
        const compared=[],geometry=[];const scale=a.width/innerWidth;
        try{
          for(const p of state.group){
            const areas=[...document.querySelector('.js-viewer-content').children].filter(n=>n.matches('.js-page-area')),index=ComicIchicomiImage.pages(state.product.pageStructure).findIndex(item=>item.index===p.index),node=areas[index].querySelector('.js-page-image'),r=node.getBoundingClientRect();
            const left=Math.max(0,r.x),top=Math.max(0,r.y),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom,state.rect.y+state.rect.height);
            const box=target.page_identity.pages.find(item=>item.index===p.index).bbox,actual=[r.x,r.y,r.right,Math.min(r.bottom,state.rect.y+state.rect.height)],expected=[state.rect.x+box[0]*state.rect.width,state.rect.y+box[1]*state.rect.height,state.rect.x+box[2]*state.rect.width,state.rect.y+box[3]*state.rect.height];
            geometry.push(Math.max(...actual.map((n,i)=>Math.abs(n-expected[i]))));
            compared.push(difference(sample(a,left*scale,top*scale,(right-left)*scale,(bottom-top)*scale),sample(b,(left-state.rect.x)*b.width/state.rect.width,(top-state.rect.y)*b.height/state.rect.height,(right-left)*b.width/state.rect.width,(bottom-top)*b.height/state.rect.height)));
          }
          const queuedDifference=difference(sample(b,0,0,b.width,b.height),sample(c,0,0,c.width,c.height));
          const refill=await ComicIchicomiNative.prepare({...s.input,position:current.position,known_positions:s.prepared.positions});
          s.prepared.frames.push(...refill.frames.filter(f=>!s.prepared.frames.some(old=>old.position===f.position)));s.prepared.positions=[...new Set([...s.prepared.positions,...refill.positions])];
          return {position:current.position,layout:current.layout,matched:true,geometry_error_px:geometry,visual_differences:compared,queued_difference:queuedDifference,refilled:refill.frames.map(f=>f.position),source_pages:target.source_pages};
        }finally{a.close();b.close();c.close();}
      },screenshot.toString('base64'));
      if(args.includes('--debug')){
        await fs.writeFile(path.join(output,mode+'-screen.png'),screenshot);
        const debug=await page.evaluate(async()=>{const state=ComicIchicomiReader.current();return {image:__ichicomiSmokeLast.current,target:__ichicomiSmokeLast.target,state:{position:state.position,rect:state.rect,layout:state.layout,group:state.group},areas:[...document.querySelector('.js-viewer-content').children].map(n=>({class:n.className,rect:n.getBoundingClientRect().toJSON()})).slice(0,5)};});
        for(const key of ['image','target'])if(debug[key])await fs.writeFile(path.join(output,mode+'-'+key+'.png'),Buffer.from(debug[key].split(',')[1],'base64'));
        delete debug.image;delete debug.target;console.log(JSON.stringify({start,debug,result}));
      }
      assert.equal(result.matched,true);assert.ok(result.queued_difference<=4.5,JSON.stringify(result));
      assert.ok(result.geometry_error_px.every(n=>n<=1.5),'Source page edges must match actual reader geometry: '+JSON.stringify(result));
      assert.ok(result.visual_differences.every(n=>n<=4.5),'Source rendering must match the actual site screenshot: '+JSON.stringify(result));turns.push(result);
      if(turn<screens-1){await page.keyboard.press('ArrowLeft');await page.waitForFunction(position=>{try{return ComicReader.current().position===position+1;}catch{return false;}},result.position,{timeout:10000});await page.waitForTimeout(800);}
    }
    const overlay=args.includes('--overlay')?await checkOverlay(page):undefined;
    const result={...start,turns,overlay};await fs.writeFile(path.join(output,mode+'.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify({mode,layout:start.layout,positions:start.positions,turns,overlay}));return result;
  }finally{await context.close();}
}
const browser=await chromium.launch({headless:true,...(args.includes('--software')?{args:['--disable-gpu']}:{}),...(process.env.COMIC_CHROMIUM_PATH?{executablePath:process.env.COMIC_CHROMIUM_PATH}:{channel:'chrome'})});
try{for(const mode of args.includes('--all')?['spread','single','hidpi','offset','scaled','fullscreen']:[option('--mode','spread')])await check(browser,mode);}
finally{await browser.close();}
