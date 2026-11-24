(()=>{
  "use strict";
  const reference=url=>{const route=ComicKadoMeta.parse(url);return route?.episode?'kadocomi:episode:'+route.episode:'';};
  function context(doc,url){
    const meta=ComicKadoMeta.read(doc,url);if(!meta)return null;
    return {title:String(meta.work?.title||'').slice(0,300),author:(meta.work?.authors||[]).map(a=>a.name).filter(Boolean).join('／').slice(0,200),
      ref:'kadocomi:work:'+meta.route.work,reader_ref:reference(url),platform:'kadocomi'};
  }
  async function contextAsync(doc,url){
    const result=context(doc,url);if(!result||result.title||!result.reader_ref)return result;
    // Next can retain the previous chapter's initial script during SPA visits.
    // Refresh public metadata without borrowing another work's title or author.
    try{
      const u=new URL(url),response=await fetch(u.pathname+u.search,{credentials:'same-origin',signal:AbortSignal.timeout(10000)});
      if(response.ok){const meta=context(new DOMParser().parseFromString(await response.text(),'text/html'),url);if(reference(location.href)===result.reader_ref&&meta?.title)return meta;}
    }catch{}
    return result;
  }
  ComicReaders.register({id:'kadocomi',label:'カドコミ',endLabel:'已到本章末',supported:url=>!!reference(url),reference,context,contextAsync,
    readerFiles:['page-fingerprint.js','readers/kadocomi-meta.js','readers/kadocomi-reader.js'],readerGlobal:'ComicKadoReader',
    nativeFiles:['native-source.js','page-fingerprint.js','readers/kadocomi-meta.js','readers/kadocomi-image.js','readers/kadocomi-native.js'],nativeGlobal:'ComicKadoNative'});
})();
