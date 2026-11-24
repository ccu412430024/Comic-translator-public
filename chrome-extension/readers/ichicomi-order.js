/* Official list order; never assume the size of an episode ID means chronology. */
(()=>{
  "use strict";
  if(globalThis.ComicIchicomiOrder)return;
  const cache=new Map(),pending=new Map(),valid=id=>typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id);
  async function load(work,episode){
    if(!valid(work)||!valid(episode))return null;
    const prior=cache.get(work);if(prior&&Date.now()<prior.expires&&(!prior.value.chapters.length||prior.value.chapters.includes(episode)))return prior.value;
    if(pending.has(work))return pending.get(work);
    const task=(async()=>{
      const fallback={work_ref:'ichicomi:work:'+work,source:'ichicomi-unavailable-v1',chapters:[]};
      try{
        const query=new URLSearchParams({type:'episode',aggregate_id:work,readable_product_id:episode});
        const info=await fetch('/api/viewer/readable_product_pagination_information?'+query,{credentials:'same-origin',signal:AbortSignal.timeout(8000)});
        if(!info.ok)throw Error();const meta=await info.json(),total=meta.readable_products_count;
        if(meta.type!=='number'||!Number.isInteger(total)||total<1||total>4096)throw Error();
        const chapters=[],titles={},seen=new Set();
        for(let offset=0;offset<total;offset+=50){
          const q=new URLSearchParams({type:'episode',aggregate_id:work,offset:String(offset),limit:'50',sort_order:'asc'});
          const response=await fetch('/api/viewer/pagination_readable_products?'+q,{credentials:'same-origin',signal:AbortSignal.timeout(8000)});
          if(!response.ok)throw Error();const items=await response.json();if(!Array.isArray(items)||!items.length||items.length>50)throw Error();
          for(const item of items){
            const id=item.readable_product_id,url=new URL(item.viewer_uri,location.origin);
            if(!valid(id)||seen.has(id)||url.origin!=='https://ichicomi.com'||url.pathname!=='/episode/'+id)throw Error();
            seen.add(id);chapters.push(id);titles[id]={numbering_title:'',sub_title:String(item.title||'').slice(0,300)};
          }
        }
        if(chapters.length!==total||!seen.has(episode))throw Error();
        const value={...fallback,source:'ichicomi-official-list-v1',chapters,titles};cache.set(work,{value,expires:Date.now()+600000});while(cache.size>8)cache.delete(cache.keys().next().value);return value;
      }catch{const value=prior?.value||fallback;cache.set(work,{value,expires:Date.now()+30000});return value;}
    })();pending.set(work,task);try{return await task;}finally{pending.delete(work);}
  }
  globalThis.ComicIchicomiOrder={load};
})();
