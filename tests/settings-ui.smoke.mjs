/* Offline browser regression; never connects to a live reader or Google.
 * npm install --no-save playwright (or set COMIC_PLAYWRIGHT_PATH to playwright-core)
 * node tests/settings-ui.smoke.mjs
 * Optional: COMIC_CHROMIUM_PATH, COMIC_UI_SCREENSHOTS (output directory).
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const {chromium}=require(process.env.COMIC_PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
const requests=[],errors=[];
let settings={gemini_backend:'developer',has_gemini_key:false,gemini_ready:false,
  vertex_project:'example-project',vertex_location:'global',vertex_auth:{message:'本機登入已備妥'},
  model:'gemini-3.5-flash-lite',gemini_models:[{id:'gemini-3.5-flash-lite',name:'Gemini 3.5 Flash-Lite'},{id:'gemini-3.8-flash',name:'Gemini 3.8 Flash'}],
  extension_path:'C:\\Example\\chrome-extension',memory_budget:{choices:[6000,12000,24000,48000]},
  cleaning_modes:[],layout_modes:[],ocr_models:[],prefetch_count_max:5,prefetch_parallelism_max:5,chapter_platforms:['pixiv','ichicomi','kadocomi'],
  gemini_acceleration:true,gpu_release:true,gpu_state:{state:'idle'},gemini_cache:{active:0},
  capabilities:{ocr:{},cleaning:{},layout:{}}};
for(const [group,ids] of Object.entries({ocr:['base','nar','paddle'],cleaning:['standard','comic-original','ctd-lama','ctd-aot','hybrid-lama','hybrid-aot'],layout:['contour','rectangle','comic-original','sam']})){
  for(const id of ids)settings.capabilities[group][id]={available:id!=='sam',reason:id==='sam'?'測試環境未安裝 SAM':''};
}
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')){
      let raw='';for await(const data of req)raw+=data;
      const body=raw?JSON.parse(raw):null;requests.push({method:req.method,path:url.pathname,body});
      let result;
      if(url.pathname==='/api/settings'){
        if(req.method==='POST'){
          settings={...settings,...body};if(body.key)settings.has_gemini_key=true;
          settings.gemini_ready=settings.gemini_backend==='vertex'||settings.has_gemini_key;
          delete settings.key;
        }
        result=settings;
      }else if(url.pathname==='/api/gemini/check')result={message:'離線測試連線成功'};
      else if(url.pathname==='/api/works')result={works:[]};
      else throw Error('Unexpected mock API request: '+url.pathname);
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));return;
    }
    let file;
    if(url.pathname==='/')file='web/reader/index.html';
    else if(url.pathname.startsWith('/popup/'))file='chrome-extension/'+url.pathname.slice(7);
    else if(['/reader.css','/reader.js'].includes(url.pathname))file='web/reader'+url.pathname;
    else if(['/model-picker.js','/gemini-connection.js','/ui-help.js','/ui-help.css'].includes(url.pathname))file='chrome-extension'+url.pathname;
    else {res.writeHead(404);res.end();return;}
    const resolved=path.resolve(root,file);assert.ok(resolved.startsWith(root+path.sep));
    const content=await fs.readFile(resolved);
    res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8'});res.end(content);
  }catch(error){errors.push(error.message);res.writeHead(500);res.end('Mock failed');}
});
async function screenshot(page,name){if(process.env.COMIC_UI_SCREENSHOTS){await fs.mkdir(process.env.COMIC_UI_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.COMIC_UI_SCREENSHOTS,name+'.png'),fullPage:false});}}
async function noOverflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No horizontal page overflow');}
async function tooltip(page,selector){
  await page.locator(selector).focus();await page.waitForSelector('[role=tooltip]:visible');
  assert.ok((await page.locator('[role=tooltip]').textContent()).length>15);
  const rect=await page.locator('[role=tooltip]').boundingBox(),viewport=page.viewportSize();
  assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=viewport.width+1&&rect.y+rect.height<=viewport.height+1,'Tooltip stays inside viewport');
  await page.keyboard.press('Escape');assert.equal(await page.locator('[role=tooltip]').isVisible(),false);
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.COMIC_CHROMIUM_PATH?{executablePath:process.env.COMIC_CHROMIUM_PATH}:{channel:'chrome'})});
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    // Abort anything outside this isolated server, including accidental live API calls.
    await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await context.addInitScript(()=>{
      localStorage.setItem('comic-reader-preferences','{"memory_tokens":24000}');
      if(!location.pathname.startsWith('/popup/'))return;
      const originalFetch=window.fetch.bind(window);
      window.fetch=(url,options)=>originalFetch(typeof url==='string'?url.replace('http://127.0.0.1:8765',location.origin):url,options);
      window.testWrites=[];window.testMessages=[];
      const prefs={mode:'tiled',ocr_model:'nar',translator:'gemini',cleaning:'hybrid-lama',layout:'contour',translation_scope:'chapter',chapter_memory_mib:2048,prefetch_count:3,prefetch_parallelism:2,memory_tokens:24000,gemini_cache:'explicit',gemini_tier:'standard',model:'gemini-3.5-flash-lite'};
      window.chrome={storage:{local:{async get(){return prefs;},async set(value){Object.assign(prefs,value);window.testWrites.push(value);}},session:{async get(){return {};},async set(){},async remove(){}}},
        tabs:{async query(){return [{id:7,title:'漫畫閱讀',url:location.search.includes('chapter')?'https://comic.pixiv.net/viewer/stories/12345':'https://viewer.bookwalker.jp/03/30/viewer.html?cid=00000000-0000-0000-0000-000000000000'}];}},
        scripting:{async executeScript(){return [];}},runtime:{async sendMessage(value){window.testMessages.push(value);return {ok:true};}}};
    });
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin);await page.waitForFunction(()=>document.querySelector('#connection').textContent==='本機服務已連線');
    assert.equal(await page.locator('img,input[type=file]').count(),0);
    assert.equal(requests.filter(x=>x.method==='POST').length,0,'Opening settings never writes or generates');
    assert.equal(await page.locator('#developer-instructions').isVisible(),true);
    assert.equal(await page.locator('#vertex-instructions').isVisible(),false);
    await noOverflow(page);await screenshot(page,'settings-desktop');
    await page.locator('#gemini-backend').selectOption('vertex');
    assert.equal(await page.locator('#vertex-instructions').isVisible(),true);
    await page.locator('#vertex-project').fill('draft-project');
    assert.match(await page.locator('#vertex-quota-command').textContent(),/draft-project/);
    assert.equal(await page.locator('#check-gemini').isDisabled(),true);
    await page.locator('#refresh-auth').click();await page.waitForFunction(()=>!document.querySelector('#refresh-auth').disabled);
    assert.equal(await page.locator('#vertex-project').inputValue(),'draft-project','Refreshing auth preserves draft');
    assert.match(await page.locator('#key-state').textContent(),/尚未儲存/);
    await page.locator('#save-settings').click();await page.waitForFunction(()=>!document.querySelector('#check-gemini').disabled);
    assert.equal(settings.vertex_project,'draft-project');
    await page.locator('#check-gemini').click();await page.waitForFunction(()=>document.querySelector('#model-status').textContent==='離線測試連線成功');
    await page.locator('#gemini-model').selectOption('custom');await page.locator('#custom-model').fill('test-model-id');
    assert.equal(await page.locator('#custom-model-field').isVisible(),true);
    await page.locator('#gemini-backend').selectOption('developer');await page.locator('#api-key').fill('offline-placeholder');
    await page.locator('#toggle-key').click();assert.equal(await page.locator('#api-key').getAttribute('type'),'text');
    await page.locator('#save-settings').click();await page.waitForFunction(()=>document.querySelector('#api-key').value==='');
    assert.equal(await page.locator('#api-key').getAttribute('type'),'password');assert.equal(settings.model,'test-model-id');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('comic-reader-preferences')).memory_tokens),24000,'Connection page leaves old reading preferences intact');
    await tooltip(page,'#settings [data-help=model]');
    await page.locator('#settings [data-help=model]').hover();
    assert.equal(await page.locator('[role=tooltip]').isVisible(),true,'Hover also opens help');
    await page.mouse.move(0,0);await page.keyboard.press('Escape');
    await page.locator('#options').scrollIntoViewIfNeeded();await screenshot(page,'option-guide');
    await page.setViewportSize({width:390,height:844});await page.goto(origin);await page.waitForFunction(()=>document.querySelector('#connection').textContent==='本機服務已連線');
    await noOverflow(page);await screenshot(page,'settings-mobile');
    await page.locator('#settings [data-help=model]').scrollIntoViewIfNeeded();await tooltip(page,'#settings [data-help=model]');
    await page.setViewportSize({width:380,height:600});
    await page.goto(origin+'/popup/popup.html');await page.waitForFunction(()=>!document.querySelector('#capture').disabled);
    const expected={mode:'tiled','ocr-model':'nar',cleaning:'hybrid-lama',layout:'contour','prefetch-count':'3','prefetch-parallelism':'2','memory-tokens':'24000','gemini-cache':'explicit'};
    for(const [id,value] of Object.entries(expected))assert.equal(await page.locator('#'+id).inputValue(),value,id+' keeps its saved value');
    assert.equal(await page.evaluate(()=>testWrites.filter(value=>'mode' in value||'memory_tokens' in value).length),0,'Loading and explaining options never rewrites translation preferences');
    assert.match(await page.locator('#mode-explanation').textContent(),/小字/);
    assert.equal(await page.locator('#layout option[value=sam]').evaluate(option=>option.disabled),true,'Unavailable SAM option stays disabled');
    assert.equal(await page.locator('#layout option[value=sam]').getAttribute('title'),'測試環境未安裝 SAM');
    await noOverflow(page);await screenshot(page,'popup-default');
    await page.locator('.option-panel').first().locator('summary').first().click();
    await page.locator('#cleaning').selectOption('ctd-aot');await page.waitForFunction(()=>window.testWrites.some(value=>value.cleaning==='ctd-aot'));
    assert.equal(await page.evaluate(()=>window.testWrites.at(-1).cleaning),'ctd-aot');
    assert.match(await page.locator('#cleaning-explanation').textContent(),/AOT/);
    await tooltip(page,'[data-help-for=cleaning]');
    await page.locator('#comic-original').click();
    await page.waitForFunction(()=>document.querySelector('#cleaning').value==='comic-original'&&document.querySelector('#layout').value==='comic-original');
    assert.match(await page.locator('#cleaning-explanation').textContent(),/Comic Translate/);
    assert.match(await page.locator('#layout-explanation').textContent(),/Comic Translate/);
    await page.locator('#mode').scrollIntoViewIfNeeded();await screenshot(page,'popup-options');
    const capture=await page.locator('#capture').boundingBox();assert.ok(capture.y>=0&&capture.y+capture.height<=600,'Translation button remains visible while scrolling');
    assert.equal(await page.locator('#translation-scope').inputValue(),'page','BookWalker does not guess a chapter boundary');
    await page.goto(origin+'/popup/popup.html?chapter');await page.waitForFunction(()=>!document.querySelector('#capture').disabled);
    assert.equal(await page.locator('#translation-scope').inputValue(),'chapter','Supported reader restores the selected scope');
    assert.equal(await page.locator('#prefetch-count').isDisabled(),true);
    assert.equal(await page.locator('#capture').textContent(),'開始整話翻譯');
    assert.equal(await page.locator('#chapter-note').isVisible(),true);
    assert.equal(await page.locator('#chapter-memory-mib').inputValue(),'2048');
    await page.locator('#chapter-memory-mib').selectOption('4096');
    await page.waitForFunction(()=>window.testWrites.some(v=>v.chapter_memory_mib===4096));
    await page.locator('#translation-scope').scrollIntoViewIfNeeded();await tooltip(page,'[data-help=chapter]');
    await noOverflow(page);await screenshot(page,'popup-chapter');
    assert.ok(requests.every(x=>!x.path.includes('/jobs')),'No translation jobs created');
    assert.deepEqual(errors,[]);console.log('Settings/popup browser regression passed (mock API, zero Google requests).');
    await context.close();
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
