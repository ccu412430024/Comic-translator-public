/* 一迅プラス identities stay strings: its IDs exceed JavaScript's safe integers. */
(()=>{
  "use strict";
  const valid=id=>typeof id==="string"&&/^[1-9]\d{0,19}$/.test(id);
  function parsed(url){try{const u=new URL(url);return u.protocol==="https:"&&u.hostname==="ichicomi.com"&&!u.port?u:null;}catch{return null;}}
  function reference(url){const id=parsed(url)?.pathname.match(/^\/episode\/([1-9]\d{0,19})\/?$/)?.[1];return id?"ichicomi:episode:"+id:"";}
  function context(doc,url,title,author=""){
    const u=parsed(url);if(!u)return null;
    let product;try{product=JSON.parse(doc?.querySelector('#episode-json')?.dataset.value||"{}").readableProduct;}catch{}
    const episode=reference(url),current=episode&&product?.id===episode.split(':').at(-1);
    const series=u.pathname.match(/^\/series\/([1-9]\d{0,19})\/?$/)?.[1]||(current&&valid(product?.series?.id)?product.series.id:"");
    const name=current?String(product.series?.title||""):episode?"":String(doc?.querySelector('.series-header-title')?.textContent||title||"").replace(/\s*[|｜]\s*一迅プラス\s*$/,"").trim();
    return {title:name.slice(0,300),author:String(author||doc?.querySelector('.series-header-author')?.textContent||"").trim().slice(0,200),
      ref:valid(series)?"ichicomi:work:"+series:"",reader_ref:episode,platform:"ichicomi"};
  }
  ComicReaders.register({id:"ichicomi",label:"一迅プラス",endLabel:"已到本章末",supported:url=>!!reference(url),reference,context,
    readerFiles:["native-source.js","readers/ichicomi-image.js","readers/ichicomi-reader.js"],readerGlobal:"ComicIchicomiReader",
    nativeFiles:["native-source.js","readers/ichicomi-image.js","readers/ichicomi-order.js","readers/ichicomi-native.js"],nativeGlobal:"ComicIchicomiNative"});
})();
