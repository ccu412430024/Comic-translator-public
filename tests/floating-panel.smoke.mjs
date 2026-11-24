/* Real closed-shadow DOM checks with synthetic pages and a fake extension API.
 * No backend, Google requests, account state or extension installation.
 * npm install --no-save playwright; node tests/floating-panel.smoke.mjs
 * Optional COMIC_PLAYWRIGHT_PATH, COMIC_CHROMIUM_PATH, COMIC_UI_SCREENSHOTS.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require(process.env.COMIC_PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),errors=[];
const fixture=`
window.testRoots=[];window.testMessages=[];window.testPageClicks=0;window.testPosition=1;
const attach=Element.prototype.attachShadow;
Element.prototype.attachShadow=function(options){const root=attach.call(this,options);if(this.dataset.comicReader)testRoots.push({host:this,root});return root;};
window.testRoot=()=>testRoots.findLast(item=>item.host.isConnected)?.root;
const listeners=[];
window.chrome={runtime:{id:'floating-test',onMessage:{addListener(fn){listeners.push(fn);}},async sendMessage(value){
  testMessages.push(value);if(value.type==='comic:reader:page')return {text:'自動預翻 3/3 · 已套用本頁譯圖',job_id:'job-'+testPosition,image:testImage};return {ok:true};
}}};
window.testMessage=value=>new Promise(resolve=>listeners[value.type.startsWith('comic:reader:')?1:0](value,{id:'floating-test'},resolve));
const c=document.getElementById('source'),pen=c.getContext('2d');
pen.fillStyle='#fffdf4';pen.fillRect(0,0,400,600);pen.strokeStyle='#829477';pen.lineWidth=3;pen.strokeRect(24,24,352,330);pen.strokeRect(24,376,165,196);pen.strokeRect(211,376,165,196);
pen.fillStyle='#e4e9dd';pen.beginPath();pen.ellipse(200,155,115,80,0,0,Math.PI*2);pen.fill();pen.fillStyle='#526c51';pen.font='22px sans-serif';pen.fillText('自製閱讀測試頁',122,160);
const translated=document.createElement('canvas');translated.width=400;translated.height=600;const brush=translated.getContext('2d');brush.drawImage(c,0,0);brush.fillStyle='#e7f3dc';brush.fillRect(115,118,170,70);brush.fillStyle='#2b5135';brush.font='24px sans-serif';brush.fillText('繁中譯圖測試',128,160);window.testImage=translated.toDataURL();
window.ComicReaders={match(){return {id:'synthetic'};}};
window.ComicReader={reference:()=> 'test:chapter',current(){const r=c.getBoundingClientRect();return {position:testPosition,fingerprint:'page-'+testPosition,width:Math.round(r.width),height:Math.round(r.height),rect:{x:r.x,y:r.y,width:r.width,height:r.height}};},async frame(){const state=this.current();return {...state,hash:'page-'+testPosition+'-'+state.width+'-'+state.height,image:testImage,sample:Array(96*64*4).fill(200)};}};
document.addEventListener('click',()=>testPageClicks++);
document.getElementById('fullscreen').onclick=()=>document.getElementById('viewer').requestFullscreen();
`;
const html=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>閱讀懸浮窗測試</title>
<style>body{margin:0;background:#f1f3eb;color:#36513d;font:15px/1.6 system-ui}h1{font-size:20px;margin:22px 32px}.viewer{display:flex;align-items:center;justify-content:center;min-height:720px;background:#f1f3eb}canvas{width:min(400px,calc(100vw - 32px));height:auto;box-shadow:0 3px 16px #26362622}button#fullscreen{position:fixed;left:18px;bottom:18px;padding:10px 16px}.viewer:fullscreen{background:#e8ecdf}</style>
<script src="/fixture.js" defer></script><script src="/page-state.js" defer></script><script src="/floating-panel.js" defer></script><script src="/content.js" defer></script><script src="/reader-content.js" defer></script>
<h1>閱讀測試 · 所有圖像與對白均為合成資料</h1><div id="viewer" class="viewer"><canvas id="source" width="400" height="600"></canvas></div><button id="fullscreen">全螢幕測試</button></html>`;
const assets=new Set(['page-state.js','floating-panel.js','content.js','reader-content.js']);
const server=http.createServer(async(req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1);
  try{if(!name){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);}
    else if(name==='fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(fixture);}
    else if(assets.has(name)){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(root,'chrome-extension',name)));}
    else {res.writeHead(404);res.end();}
  }catch(error){errors.push(error.message);res.writeHead(500);res.end();}
});
async function rect(page,selector='.floating-panel'){return page.evaluate(selector=>{const r=testRoot()?.querySelector(selector)?.getBoundingClientRect();return r?{x:r.x,y:r.y,width:r.width,height:r.height}:null;},selector);}
async function click(page,selector){const r=await rect(page,selector);assert.ok(r);await page.mouse.click(r.x+r.width/2,r.y+r.height/2);}
async function drag(page,left,top){const r=await rect(page,'.drag-handle');await page.mouse.move(r.x+18,r.y+10);await page.mouse.down();await page.mouse.move(left,top,{steps:8});await page.mouse.up();}
async function bounded(page){await page.waitForFunction(()=>{const r=testRoot()?.querySelector('.floating-panel')?.getBoundingClientRect();return r&&r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;},null,{timeout:1500});const r=await rect(page),v=page.viewportSize();assert.ok(r&&r.x>=0&&r.y>=0&&r.x+r.width<=v.width+1&&r.y+r.height<=v.height+1,JSON.stringify({rect:r,viewport:v}));}
async function screenshot(page,name){if(process.env.COMIC_UI_SCREENSHOTS){await fs.mkdir(process.env.COMIC_UI_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.COMIC_UI_SCREENSHOTS,name+'.png')});}}
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({headless:true,...(process.env.COMIC_CHROMIUM_PATH?{executablePath:process.env.COMIC_CHROMIUM_PATH}:{channel:'chrome'})});
  const context=await browser.newContext({viewport:{width:1200,height:850}}),origin='http://127.0.0.1:'+server.address().port;
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);
  await page.waitForFunction(()=>!!globalThis.ComicFloatingPanel&&!!globalThis.__comicReaderContent);
  await page.evaluate(async()=>{const ticket=await testMessage({type:'comic:prepare',select:false});window.testTicket=ticket;await testMessage({type:'comic:result',token:ticket.token,rect:ComicReader.current().rect,image:testImage,metrics:{mode_name:'RT-DETR',cleaning_name:'氣泡優先＋LaMa',layout_name:'氣泡輪廓排版',translated_blocks:8}});});
  assert.ok(await rect(page));await bounded(page);await screenshot(page,'expanded');
  const old=await rect(page);await drag(page,240,160);const moved=await rect(page);assert.ok(moved.x<old.x-100&&moved.y>old.y+50,'Header drag moves panel');
  const expanded=moved.height;await click(page,'.fold-button');assert.ok((await rect(page)).height<expanded-20,'Collapse hides detail and actions');
  assert.equal(await page.evaluate(()=>testRoot().querySelector('canvas').hidden),false,'Collapse preserves translated artwork');
  assert.equal(await page.evaluate(()=>testRoot().querySelector('.fold-button').getAttribute('aria-expanded')),'false');
  await screenshot(page,'collapsed');await drag(page,5,5);await bounded(page);await drag(page,1198,848);await bounded(page);
  await click(page,'.fold-button');await bounded(page);
  await page.evaluate(()=>testRoot().querySelector('.drag-handle').focus());const beforeKey=await rect(page);await page.keyboard.press('ArrowLeft');assert.ok((await rect(page)).x<beforeKey.x);
  await page.keyboard.press('Home');assert.ok((await rect(page)).x>700);
  const wasHidden=await page.evaluate(()=>testRoot().querySelector('canvas').hidden);await click(page,'.floating-actions button');assert.equal(await page.evaluate(()=>testRoot().querySelector('canvas').hidden),!wasHidden);
  await click(page,'.fold-button');const saved=await rect(page);await click(page,'.close-button');assert.equal(await rect(page),null);
  assert.equal(await page.evaluate(()=>testPageClicks),0,'Panel clicks and drags never become reader clicks, including close');
  await page.evaluate(async()=>{await testMessage({type:'comic:reader:prepare',run_id:'test-run'});await testMessage({type:'comic:reader:watch',run_id:'test-run'});});
  await page.waitForFunction(()=>testRoot()?.querySelector('canvas'));
  assert.equal(await page.evaluate(()=>testRoot().querySelector('.fold-button').getAttribute('aria-expanded')),'false','State persists in the same tab across reading operations');
  assert.equal(Math.round((await rect(page)).x),Math.round(saved.x));
  const calls=await page.evaluate(()=>testMessages.filter(m=>m.type==='comic:reader:page').length);
  await page.evaluate(()=>window.testPosition=2);await page.waitForFunction(()=>testMessages.some(m=>m.type==='comic:reader:diagnostic'&&m.position===2));
  assert.ok(await page.evaluate(calls=>testMessages.filter(m=>m.type==='comic:reader:page').length>calls,calls),'Collapsed automatic translation keeps following pages');
  assert.equal(await page.evaluate(()=>testMessages.filter(m=>m.type==='comic:reader:stop').length),0);
  await click(page,'.fold-button');await drag(page,750,170);await screenshot(page,'automatic');
  await page.locator('#fullscreen').click();await page.waitForFunction(()=>!!document.fullscreenElement);await page.waitForFunction(()=>testRoots.findLast(item=>item.host.isConnected)?.host.parentNode===document.fullscreenElement);await bounded(page);
  assert.ok(await page.evaluate(()=>testRoot().querySelector('canvas')),'Fullscreen keeps overlay');
  await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement&&testRoots.findLast(item=>item.host.isConnected)?.host.parentNode===document.documentElement);await bounded(page);
  await page.setViewportSize({width:280,height:240});await bounded(page);
  await page.evaluate(()=>testMessage({type:'comic:reader:status',run_id:'test-run',text:'正在等待後續畫面。'.repeat(60)}));await bounded(page);
  await click(page,'.fold-button');await bounded(page);await screenshot(page,'narrow');
  await click(page,'.close-button');await page.waitForFunction(()=>!testRoot());
  assert.equal(await page.evaluate(()=>testMessages.filter(m=>m.type==='comic:reader:stop').length),1);
  const stoppedCalls=await page.evaluate(()=>testMessages.filter(m=>m.type==='comic:reader:page').length);await page.waitForTimeout(900);
  assert.equal(await page.evaluate(()=>testMessages.filter(m=>m.type==='comic:reader:page').length),stoppedCalls,'Close stops automatic probing');
  assert.deepEqual(errors,[]);await context.close();console.log('Floating panel browser regression passed: drag, collapse, isolation, page following, fullscreen, bounds and stop.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
