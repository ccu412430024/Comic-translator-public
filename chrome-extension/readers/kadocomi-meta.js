/* Public catalogue metadata only; opaque episode codes are never page numbers. */
(()=>{
  "use strict";
  if(globalThis.ComicKadoMeta)return;
  const workPattern=/^KC_[0-9]{6}_S$/,episodePattern=/^KC_[0-9]{16}_E$/;
  function parse(url){
    try{const u=new URL(url);if(u.protocol!=="https:"||u.hostname!=="comic-walker.com"||u.port||u.username||u.password)return null;
      const m=u.pathname.match(/^\/detail\/(KC_[0-9]{6}_S)(?:\/episodes\/(KC_[0-9]{16}_E))?\/?$/);
      return m?{work:m[1],episode:m[2]||""}:null;
    }catch{return null;}
  }
  function read(doc,url){
    const route=parse(url);if(!route)return null;
    let props;try{props=JSON.parse(doc?.querySelector('#__NEXT_DATA__')?.textContent||'{}').props?.pageProps;}catch{}
    if(props?.workCode!==route.work||route.episode&&props.episodeCode!==route.episode)return {route};
    const queries=props.dehydratedState?.queries||[],find=path=>queries.find(q=>q.queryKey?.[0]===path&&q.queryKey[1]?.workCode===route.work&&
      (path!=='/api/contents/details/episode'||!q.queryKey[1]?.episodeCode||q.queryKey[1].episodeCode===route.episode))?.state?.data;
    const detail=find('/api/contents/details/work'),episode=find('/api/contents/details/episode')?.episode;
    if(detail?.work?.code!==route.work||route.episode&&episode?.code!==route.episode)return {route};
    return {route,work:detail.work,detail,episode,episodeId:episode?.id||""};
  }
  function order(meta){
    const fallback={work_ref:'kadocomi:work:'+meta.route.work,source:'kadocomi-unavailable-v1',chapters:[]};
    const entries=[...(meta.detail?.firstEpisodes?.result||[]),...(meta.detail?.latestEpisodes?.result||[]),meta.episode].filter(Boolean),known=new Map();
    for(const e of entries){
      const rank=e.internal?.episodeNo;
      if(!episodePattern.test(e.code)||!Number.isInteger(rank)||rank<1||rank>1_000_000)continue;
      if(known.has(e.code)&&known.get(e.code).rank!==rank)return fallback;
      known.set(e.code,{rank,numbering_title:String(e.title||'').trim().slice(0,120),sub_title:String(e.subTitle||'').trim().slice(0,300)});
    }
    const sorted=[...known].sort((a,b)=>a[1].rank-b[1].rank);
    if(!known.has(meta.route.episode)||sorted.length>4096||new Set(sorted.map(([,e])=>e.rank)).size!==sorted.length)return fallback;
    // first/latest lists can be partial. Carry official ordinals so visiting a
    // middle chapter can extend the saved order without erasing known chapters.
    return {...fallback,source:'kadocomi-official-list-v1',chapters:sorted.map(([id])=>id),
      ordinals:Object.fromEntries(sorted.map(([id,e])=>[id,e.rank])),
      titles:Object.fromEntries(sorted.map(([id,{numbering_title,sub_title}])=>[id,{numbering_title,sub_title}]))};
  }
  globalThis.ComicKadoMeta={parse,read,order,workPattern,episodePattern};
})();
