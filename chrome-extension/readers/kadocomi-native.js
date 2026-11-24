(()=>{
  "use strict";
  if(globalThis.ComicKadoNative?.status?.()?.version===2)return;
  let preparing=false,lastError='',pageCount=0;
  const status=()=>({version:2,native_pages:true,ready:!!pageCount,page_count:pageCount,...ComicKadoImage.status(),last_error:lastError});
  async function prepare(input){
    if(preparing)throw Error('カドコミ預讀正在準備中。');
    if(!ComicKadoImage.reference()||input.book_ref!==ComicKadoImage.reference()||!Number.isInteger(input.position)||input.position<1||!Number.isInteger(input.count)||input.count<0||input.count>5||![input.width,input.height].every(n=>Number.isInteger(n)&&n>=128&&n<=8192)||input.width*input.height>20_000_000)throw Error('カドコミ預讀參數無效。');
    preparing=true;lastError='';
    try{
      const data=await ComicKadoImage.episode(input.layout),groups=ComicKadoImage.groups(input.layout,data.pages.length);pageCount=groups.length;
      if(input.position>groups.length)throw Error('カドコミ閱讀位置與頁序不符。');
      const known=new Set((input.known_positions||[]).slice(0,10)),frames=[],positions=[];
      for(let position=input.position;position<=Math.min(groups.length,input.position+input.count);position++){
        positions.push(position);if(position!==input.position&&known.has(position))continue;
        if(input.book_ref!==ComicKadoImage.reference())throw Error('閱讀章節已變更。');
        const rendered=await ComicKadoImage.render(data,groups[position-1],input);
        if(input.book_ref!==ComicKadoImage.reference())throw Error('閱讀章節已變更。');
        const {regions,...pixels}=rendered;
        frames.push({position,width:input.width,height:input.height,...pixels,source_pages:regions.map(p=>p.index),page_identity:{book_ref:input.book_ref,pages:regions,chapter_order:data.order}});
      }
      return {book_ref:input.book_ref,positions,frames,native:status()};
    }catch(error){lastError=error.name==='TimeoutError'?'カドコミ載入逾時，稍後重試。':error.message;throw Error(lastError);}
    finally{preparing=false;}
  }
  async function chapter(input){const data=await ComicKadoImage.episode(input.layout);return {book_ref:ComicKadoImage.reference(),total:ComicKadoImage.groups(input.layout,data.pages.length).length};}
  globalThis.ComicKadoNative={prepare,status,chapter};
})();
