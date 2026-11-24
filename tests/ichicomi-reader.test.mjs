import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const files=['registry','ichicomi','ichicomi-image','ichicomi-order','ichicomi-native'];
const sources=Object.fromEntries(await Promise.all(files.map(async id=>[id,await readFile(new URL('../chrome-extension/readers/'+id+'.js',import.meta.url),'utf8')])));
const episode='12200000000000000003',series='12200000000000000001',ref='ichicomi:episode:'+episode;
const image=index=>({type:'main',src:'https://cdn-img.ichicomi.com/public/page/'+index,width:600,height:800});
const product=()=>({id:episode,series:{id:series,title:'測試作品'},pageStructure:{readingDirection:'rtl',choJuGiga:'baku',startPosition:'latter',pages:[{type:'other'},image(1),image(2),image(3),{type:'other'}]}});
function environment(value=product()){
  const env={URL,URLSearchParams,AbortSignal,location:{hostname:'ichicomi.com',origin:'https://ichicomi.com',pathname:'/episode/'+episode},
    document:{querySelector:()=>({dataset:{value:JSON.stringify({readableProduct:value})}})}};
  vm.createContext(env);for(const file of files.slice(0,3))vm.runInContext(sources[file],env);return env;
}
const plain=value=>JSON.parse(JSON.stringify(value));
test('exact host and opaque IDs keep works distinct from chapters without retaining URL parameters',()=>{
  const h=environment(),r=h.ComicReaders,url='https://ichicomi.com/episode/'+episode+'?access_token=do-not-store';
  assert.equal(r.match(url).id,'ichicomi');assert.equal(r.reference(url),ref);
  const context=r.context(h.document,url,'章節標題 | 網站');assert.equal(context.ref,'ichicomi:work:'+series);assert.equal(context.title,'測試作品');assert.equal(context.reader_ref,ref);
  assert.ok(!JSON.stringify(context).includes('do-not-store'));
  for(const url of ['https://ichicomi.com.evil.test/episode/'+episode,'http://ichicomi.com/episode/'+episode,'https://ichicomi.com/episode/0','https://ichicomi.com/episode/'+episode+'0','https://ichicomi.com/series/'+series])assert.equal(r.match(url),null);
  h.location.pathname='/episode/12200000000000000004';assert.throws(()=>h.ComicIchicomiImage.product(),/章節載入/);
  assert.equal(r.context(h.document,'https://ichicomi.com'+h.location.pathname,'上一話 | 舊作品').ref,'');
});
test('cover blanks, advertisements, full-width pages and hidden pages preserve original physical indices',()=>{
  const h=environment(),g=(s,mode='spread')=>plain(h.ComicIchicomiImage.groups(s,mode)).map(group=>group.map(p=>p.index));
  const s=product().pageStructure;assert.deepEqual(g(s),[[1],[2,3]]);assert.deepEqual(g(s,'single'),[[1],[2],[3]]);
  s.pages=[image(0),image(1),image(2)];assert.deepEqual(g(s),[[0],[1,2]]);
  s.startPosition='former';assert.deepEqual(g(s),[[0,1],[2]]);
  s.pages=[{...image(0),align:'center'},image(1),image(2)];assert.deepEqual(g(s),[[0],[1,2]]);
  s.startPosition='latter';s.pages=[{type:'other',hide:'spread'},image(1),image(2)];assert.deepEqual(g(s),[[1],[2]]);
});
test('image loader rejects untrusted origins and impossible dimensions before issuing a request',async()=>{
  const h=environment();let calls=0;h.fetch=()=>{calls++;throw Error('must not fetch');};
  for(const p of [{...image(0),src:'https://cdn-img.ichicomi.com.evil.test/image'},{...image(0),src:'https://user:password@cdn-img.ichicomi.com/image'},{...image(0),width:100000}])await assert.rejects(h.ComicIchicomiImage.load(p,'baku'));
  assert.equal(calls,0);
});
test('source rendering carries a measured paper seam and keeps old centered layouts compatible',async()=>{
  const h=environment(),canvases=[];
  h.document.createElement=()=>{const calls=[],canvas={width:0,height:0,calls,getContext:()=>({fillRect(){},drawImage(...args){calls.push(args);}}),toDataURL:()=> 'data:image/png;base64,fake'};canvases.push(canvas);return canvas;};
  h.fetch=async()=>({ok:true,blob:async()=>({size:10})});h.createImageBitmap=async()=>({width:600,height:800,close(){}});
  const group=[{...image(1),index:1,slot:1,span:1}],input={width:1000,height:600,layout:{mode:'spread',slot_ratio:.4,center_ratio:.55}};
  await h.ComicIchicomiImage.render(product(),group,input);assert.equal(canvases[0].calls.at(-1)[1],150);
  await h.ComicIchicomiImage.render(product(),group,{...input,layout:{mode:'spread',slot_ratio:.4}});assert.equal(canvases[2].calls.at(-1)[1],100);
  await assert.rejects(h.ComicIchicomiImage.render(product(),group,{...input,layout:{...input.layout,center_ratio:NaN}}),/對位無效/);
});

test('native page atlases retain original pixels and follow the actual left-to-right paper order',async()=>{
  const h=environment(),packed=[];
  h.document.createElement=()=>({width:0,height:0,getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=> 'data:image/png;base64,viewport'});
  h.fetch=async()=>({ok:true,blob:async()=>({size:10})});
  h.createImageBitmap=async()=>({width:600,height:800,close(){}});
  h.ComicNativeSource={pack(items){packed.push(items);return {image:'data:image/png;base64,native',pages:items.map(p=>({index:p.index,bbox:[0,0,p.image.width,p.image.height]}))};}};
  const group=[{...image(1),index:1,slot:0,span:1},{...image(2),index:2,slot:1,span:1}];
  const result=await h.ComicIchicomiImage.render(product(),group,{width:1000,height:600,layout:{mode:'spread',slot_ratio:.4},include_native:true});
  assert.deepEqual(plain(packed[0].map(p=>p.index)),[2,1]);
  assert.ok(packed[0].every(p=>p.image.width===600&&p.image.height===800));
  assert.equal(result.native_source.image,'data:image/png;base64,native');
});
test('official ascending pagination keeps 20-digit IDs as strings and records titles without loading locked pages',async()=>{
  const h=environment(),calls=[];const ids=Array.from({length:55},(_,i)=>(12200000000000000000n+BigInt(i+1)).toString());
  h.fetch=async url=>{const u=new URL(url,h.location.origin);calls.push(u);return {ok:true,async json(){if(u.pathname.endsWith('_information'))return {type:'number',readable_products_count:55};const start=Number(u.searchParams.get('offset'));return ids.slice(start,start+50).map(id=>({readable_product_id:id,title:'章節 '+id,viewer_uri:'https://ichicomi.com/episode/'+id,purchase_info:{can_read:false}}));}};};
  vm.runInContext(sources['ichicomi-order'],h);const order=await h.ComicIchicomiOrder.load(series,episode);
  assert.equal(order.source,'ichicomi-official-list-v1');assert.deepEqual(plain(order.chapters),ids);assert.equal(order.titles[episode].sub_title,'章節 '+episode);
  assert.deepEqual(calls.slice(1).map(u=>u.searchParams.get('offset')),['0','50']);assert.ok(calls.slice(1).every(u=>u.searchParams.get('sort_order')==='asc'));
  await h.ComicIchicomiOrder.load(series,episode);assert.equal(calls.length,3);
});
test('failed or invalid chapter lists do not invent an ID-based chronology',async()=>{
  const h=environment();h.fetch=async()=>({ok:true,json:async()=>({type:'custom_tabs',readable_products_count:3})});vm.runInContext(sources['ichicomi-order'],h);
  const order=await h.ComicIchicomiOrder.load(series,episode);assert.equal(order.source,'ichicomi-unavailable-v1');assert.deepEqual(plain(order.chapters),[]);
});
test('native read-ahead skips already prepared positions, omits ads and stops at the chapter end',async()=>{
  const h=environment();const renders=[];h.ComicIchicomiImage.render=async(p,group,input)=>{renders.push(group.map(p=>p.index));return {image:'data:image/png;base64,fake',regions:group.map((p,i)=>({index:p.index,bbox:[i/2,0,(i+1)/2,1]}))};};
  h.ComicIchicomiOrder={load:async()=>null};vm.runInContext(sources['ichicomi-native'],h);
  const input={book_ref:ref,position:1,count:5,width:1400,height:800,layout:{mode:'spread',slot_ratio:.4}};
  const output=await h.ComicIchicomiNative.prepare(input);assert.deepEqual(plain(output.positions),[1,2]);assert.deepEqual(plain(output.frames.map(f=>f.source_pages)),[[1],[2,3]]);
  assert.equal(output.frames[0].page_identity.book_ref,ref);
  renders.length=0;const again=await h.ComicIchicomiNative.prepare({...input,known_positions:[2]});assert.deepEqual(plain(again.positions),[1,2]);assert.equal(again.frames.length,1);
  await assert.rejects(h.ComicIchicomiNative.prepare({...input,count:6}),/參數無效/);await assert.rejects(h.ComicIchicomiNative.prepare({...input,book_ref:'ichicomi:episode:2'}),/參數無效/);
});
