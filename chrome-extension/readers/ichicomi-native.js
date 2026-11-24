/* Read-ahead is limited to main pages provided by this open chapter's reader. */
(()=>{
  "use strict";
  if(globalThis.ComicIchicomiNative?.status?.()?.version===2&&globalThis.ComicIchicomiNative.chapter)return;
  let preparing=false,lastError='',pageCount=0;
  const reference=()=>location.hostname==='ichicomi.com'&&/^\/episode\/[1-9]\d{0,19}\/?$/.test(location.pathname)?'ichicomi:episode:'+location.pathname.match(/\d+/)[0]:'';
  function status(){return {version:2,native_pages:true,ready:!!pageCount,page_count:pageCount,...ComicIchicomiImage.status(),last_error:lastError};}
  async function prepare(input){
    if(preparing)throw new Error('一迅プラス預讀正在準備中。');
    if(!reference()||input.book_ref!==reference()||!Number.isInteger(input.position)||input.position<1||!Number.isInteger(input.count)||input.count<0||input.count>5)throw new Error('一迅プラス預讀參數無效。');
    preparing=true;lastError='';
    try{
      const product=ComicIchicomiImage.product(),groups=ComicIchicomiImage.groups(product.pageStructure,input.layout?.mode);pageCount=groups.length;
      if(input.position>groups.length)throw new Error('閱讀器頁序與章節資料不符。');
      const order=await ComicIchicomiOrder.load(product.series.id,product.id),known=new Set((input.known_positions||[]).slice(0,10)),positions=[],frames=[];
      for(let p=input.position;p<=Math.min(groups.length,input.position+input.count);p++){
        positions.push(p);if(p!==input.position&&known.has(p))continue;
        if(reference()!==input.book_ref)throw new Error('閱讀章節已變更。');
        const rendered=await ComicIchicomiImage.render(product,groups[p-1],input),page_identity={book_ref:input.book_ref,pages:rendered.regions};if(order)page_identity.chapter_order=order;
        if(reference()!==input.book_ref)throw new Error('閱讀章節已變更。');
        frames.push({position:p,width:input.width,height:input.height,image:rendered.image,native_source:rendered.native_source,source_pages:rendered.regions.map(r=>r.index),page_identity});
      }
      return {book_ref:input.book_ref,positions,frames,native:status()};
    }catch(error){lastError=error.name==='TimeoutError'?'一迅プラス載入逾時，稍後重試。':error.message;throw new Error(lastError);}
    finally{preparing=false;}
  }
  function chapter(input){const product=ComicIchicomiImage.product();return {book_ref:reference(),total:ComicIchicomiImage.groups(product.pageStructure,input.layout?.mode).length};}
  globalThis.ComicIchicomiNative={prepare,status,chapter};
})();
