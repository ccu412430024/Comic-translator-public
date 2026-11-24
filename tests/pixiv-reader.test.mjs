import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,createHash} from 'node:crypto';
import vm from 'node:vm';
const root=new URL('../chrome-extension/',import.meta.url);
const sources=Object.fromEntries(await Promise.all(['native-source.js','readers/registry.js','readers/bookwalker.js','readers/pixiv.js','book-context.js','readers/pixiv-image.js','readers/pixiv-order.js','readers/pixiv-native.js'].map(async file=>[file,await readFile(new URL(file,root),'utf8')])));
function registry(){const sandbox={URL};vm.createContext(sandbox);for(const file of ['readers/registry.js','readers/bookwalker.js','readers/pixiv.js','book-context.js'])vm.runInContext(sources[file],sandbox);return sandbox;}
function doc(props,metadata={}){return {title:metadata.title||'',querySelector(selector){if(selector==='#__NEXT_DATA__')return {textContent:JSON.stringify({props:{pageProps:props}})};if(selector==='meta[property="og:image"]')return {content:metadata.image||''};return null;}};}

test('registry routes platforms exactly, keeping work catalogues separate from chapter sessions',()=>{
  const {ComicReaders:r,ComicBookContext:c}=registry();
  assert.equal(r.match('https://comic.pixiv.net/viewer/stories/50313').id,'pixiv');
  for(const url of ['http://comic.pixiv.net/viewer/stories/50313','https://comic.pixiv.net.evil.test/viewer/stories/50313','https://comic.pixiv.net/works/5424','https://comic.pixiv.net/viewer/stories/0'])assert.equal(r.match(url),null);
  const url='https://comic.pixiv.net/viewer/stories/50313?access_token=private';
  const first=c.read(doc({id:'50313',workId:5424},{title:'第1話 はじめまして | テスト作品 - pixivコミック'}),url);
  const second=c.read(doc({id:'50767',workId:5424},{title:'第2話 キス | テスト作品 - pixivコミック'}),url.replace('50313','50767'));
  assert.equal(first.title,'テスト作品');assert.equal(first.ref,second.ref);assert.notEqual(first.reader_ref,second.reader_ref);
  assert.equal(first.ref,'pixiv:work:5424');assert.ok(!JSON.stringify(first).includes('private'));
  assert.equal(r.matches(url,second.reader_ref),false);
});

test('SPA metadata does not classify a new chapter using the previous work props',()=>{
  const {ComicBookContext:c}=registry();
  const result=c.read(doc({id:'50313',workId:5424},{title:'第1話 | 別の作品 - pixivコミック',image:'https://comic.pixiv.net/ogimage/works/9999?t=1'}),'https://comic.pixiv.net/viewer/stories/222');
  assert.equal(result.ref,'pixiv:work:9999');assert.equal(result.title,'別の作品');
});

const pixelSandbox={crypto:webcrypto,TextEncoder,Uint8ClampedArray,Uint32Array};vm.createContext(pixelSandbox);vm.runInContext(sources['readers/pixiv-image.js'],pixelSandbox);
test('pixel restoration matches vectors from the official reader, including partial grid edges',async()=>{
  // Official public reader module 80976, captured 2026-10-21. No manga pixels.
  for(const [width,expected] of [[64,'05ea220c0b93210ec14699673ee77de565766e003a690ee60e5ade9e3b4c70e8'],[130,'19dd835858474e51f10f33eab6e63c7b5322e0e46a02e0b701ef8fa4a271965d']]){
    const data=Uint8ClampedArray.from({length:width*65*4},(_,i)=>(i*17+Math.floor(i/31))%256);
    const output=await pixelSandbox.ComicPixivImage.restore(data,width,65,32,'public-test-vector');
    assert.equal(createHash('sha256').update(output).digest('hex'),expected);
  }
  await assert.rejects(pixelSandbox.ComicPixivImage.restore(new Uint8ClampedArray(4),0,1,32,'x'));
});
test('spread grouping accounts for leading and trailing blanks without inventing physical page IDs',()=>{
  const groups=(...args)=>JSON.parse(JSON.stringify(pixelSandbox.ComicPixivImage.groups(...args)));
  assert.deepEqual(groups(4,'spread',true),[[null,0],[1,2],[3,null]]);
  assert.deepEqual(groups(3,'spread',false),[[0,1],[2,null]]);
  assert.deepEqual(groups(1,'spread',true),[[0]]);
  assert.deepEqual(groups(3,'single',true),[[0],[1],[2]]);
});

function native({state='readable',displayable=true,host='img-comic.pximg.net',stale=false,episodeId=50313,empty=false,previous=null,workId=null}={}){
  const calls=[],props={id:'50313',salt:'public-test-salt',workId},newProps={id:'50313',salt:'new-public-salt',workId};
  const value={id:episodeId,state,is_displayable:displayable,two_page_layout:'left',pages:empty?[]:Array.from({length:40},(_,i)=>({url:`https://${host}/page/${i}`,width:712,height:1024,gridsize:32,key:''}))};
  if(displayable==='absent')delete value.is_displayable;
  const sandbox={location:{hostname:'comic.pixiv.net',pathname:'/viewer/stories/50313'},URL,crypto:webcrypto,TextEncoder,Uint8ClampedArray,Uint32Array,AbortSignal,ImageData:class{},
    document:{getElementById(){return {textContent:JSON.stringify({props:{pageProps:stale?{id:'111',salt:'old'}:props}})};},createElement(){return {width:0,height:0,getContext(){return {fillRect(){},drawImage(){}};},toDataURL(){return 'data:image/png;base64,test';}};}},
    DOMParser:class {parseFromString(){return {getElementById(){return {textContent:JSON.stringify({props:{pageProps:newProps}})};}};}},
    async fetch(url,options){calls.push({url:String(url),options});if(String(url).startsWith('/viewer/'))return {ok:true,async text(){return '<html></html>';}};if(String(url).startsWith('/api/app/works/'))return {ok:true,async json(){return {data:{episodes:[{episode:{id:50313,numbering_title:'第1話',sub_title:'はじめまして'}},{episode:{id:50767}}]}};}};if(String(url).startsWith('/api/'))return {ok:true,async json(){return {data:{reading_episode:value}};}};return {ok:true,async blob(){return {size:5};}};},
    async createImageBitmap(){return {width:712,height:1024,close(){}};}};
  if(previous)sandbox.ComicPixivNative=previous;
  vm.createContext(sandbox);vm.runInContext(sources['native-source.js'],sandbox);vm.runInContext(sources['readers/pixiv-image.js'],sandbox);vm.runInContext(sources['readers/pixiv-order.js'],sandbox);vm.runInContext(sources['readers/pixiv-native.js'],sandbox);
  const input={book_ref:'pixiv:episode:50313',position:1,count:5,width:1400,height:1000,background:'white',layout:{mode:'spread'}};
  return {adapter:sandbox.ComicPixivNative,input,calls,sandbox};
}
test('unreadable chapters never request page images even if displayable and page data are present',async()=>{
  for(const state of ['not_publishing','locked','expired',null]){
    const h=native({state});await assert.rejects(h.adapter.prepare(h.input),/目前無法閱讀/);
    assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/app/episodes/50313/read_v4');
  }
});
test('readable chapters work when is_displayable is false or absent, matching official episode 55937',async()=>{
  for(const displayable of [false,null,'absent']){
    const h=native({displayable});const result=await h.adapter.prepare({...h.input,count:0});
    assert.equal(result.frames.length,1);assert.ok(h.calls.some(call=>call.url.startsWith('https:')));
    assert.equal(h.adapter.status().read_state,'readable');assert.equal(h.adapter.status().is_displayable,displayable==='absent'?null:displayable);
  }
});
test('missing pages or mismatched chapter identities stop before requesting images',async()=>{
  for(const [options,message] of [[{empty:true},/頁面資料/],[{episodeId:999},/目前章節未能對應/]]){
    const h=native(options);await assert.rejects(h.adapter.prepare(h.input),message);assert.equal(h.calls.length,1);
  }
});
test('reinjection replaces the old gate but retains the current adapter and its cached images',async()=>{
  const old={status(){return {version:1};}},h=native({previous:old});
  assert.notEqual(h.adapter,old);assert.equal(h.adapter.status().version,5);
  await h.adapter.prepare({...h.input,count:0});const before=h.calls.length;
  vm.runInContext(sources['readers/pixiv-native.js'],h.sandbox);
  assert.equal(h.sandbox.ComicPixivNative,h.adapter);
  await h.adapter.prepare({...h.input,count:0});assert.equal(h.calls.length,before);
});
test('chapter changes do not report the previous chapter cache as ready',async()=>{
  const h=native();await h.adapter.prepare({...h.input,count:0});assert.equal(h.adapter.status().ready,true);
  h.sandbox.location.pathname='/viewer/stories/55937';
  assert.equal(h.adapter.status().ready,false);assert.equal(h.adapter.status().page_count,0);
  assert.equal(h.adapter.status().episode_id,'55937');assert.equal(h.adapter.status().read_state,null);
  assert.ok(!JSON.stringify(h.adapter.status()).includes('/page/'));
});
test('native public loader validates identity, sources and range before loading images',async()=>{
  const h=native({host:'img-comic.pximg.net.evil.test'});
  await assert.rejects(h.adapter.prepare({...h.input,count:6}),/參數無效/);assert.equal(h.calls.length,0);
  await assert.rejects(h.adapter.prepare({...h.input,book_ref:'pixiv:episode:999'}),/參數無效/);assert.equal(h.calls.length,0);
  await assert.rejects(h.adapter.prepare(h.input),/圖片來源尚未支援/);assert.equal(h.calls.length,1);
});
test('native prefetch preserves the full window while loading only the missing tail and bounds image RAM',async()=>{
  const h=native();const result=await h.adapter.prepare(h.input);
  assert.deepEqual(Array.from(result.positions),[1,2,3,4,5,6]);assert.equal(result.frames.length,6);
  assert.deepEqual(Array.from(result.frames[0].source_pages),[0]);
  const before=h.calls.filter(c=>c.url.startsWith('https:')).length;
  const next=await h.adapter.prepare({...h.input,position:2,known_positions:[1,2,3,4,5,6]});
  assert.deepEqual(Array.from(next.positions),[2,3,4,5,6,7]);assert.deepEqual(Array.from(next.frames,f=>f.position),[2,7]);
  assert.equal(h.calls.filter(c=>c.url.startsWith('https:')).length-before,2);assert.ok(h.adapter.status().decoded_images<=12);
  assert.equal(h.calls.filter(c=>c.url.startsWith('/api/')).length,1);
  assert.ok(!JSON.stringify(h.adapter.status()).includes('/page/'));
});
test('SPA chapter loading refreshes public HTML rather than reusing a stale request hash',async()=>{
  const h=native({stale:true});await h.adapter.prepare({...h.input,count:0});
  assert.equal(h.calls[0].url,'/viewer/stories/50313');
  const request=h.calls[1],time=request.options.headers['X-Client-Time'];
  assert.equal(request.options.headers['X-Client-Hash'],createHash('sha256').update(time+'new-public-salt').digest('hex'));
});

test('native page identities carry official chapter order without changing image geometry',async()=>{
  const h=native({workId:5424}),result=await h.adapter.prepare({...h.input,count:0});
  const order=result.frames[0].page_identity.chapter_order;
  assert.equal(order.work_ref,'pixiv:work:5424');assert.equal(order.source,'pixiv-official-list-v1');
  assert.deepEqual(Array.from(order.chapters),['50313','50767']);
  assert.equal(order.titles['50313'].numbering_title,'第1話');assert.equal(order.titles['50313'].sub_title,'はじめまして');
  assert.equal(result.native.chapter_order_count,2);
  assert.ok(h.calls.some(call=>call.url==='/api/app/works/5424/episodes/v2?order=asc&page=1'));
  assert.ok(!JSON.stringify(order).includes('salt'));
});

test('native atlases retain source resolution in spread, single and vertical modes including blank slots',async()=>{
  for(const mode of ['spread','single','vertical']){
    const h=native();
    const first=(await h.adapter.prepare({...h.input,count:0,include_native:true,layout:{mode}})).frames[0];
    assert.equal(h.adapter.status().native_pages,true);
    assert.deepEqual(Array.from(first.native_source.pages,p=>Array.from(p.bbox.slice(2))),[[712,1024]]);
    assert.equal(first.surface_regions.length,1);
    const next=(await h.adapter.prepare({...h.input,position:2,count:0,include_native:true,layout:{mode}})).frames[0];
    assert.deepEqual(Array.from(next.native_source.pages,p=>p.index),mode==='spread'?[2,1]:[1]);
    const viewOnly=(await h.adapter.prepare({...h.input,count:0,include_native:false,layout:{mode}})).frames[0];
    assert.equal(viewOnly.native_source,undefined);
  }
});
