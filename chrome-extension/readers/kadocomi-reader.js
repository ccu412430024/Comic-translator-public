/* Observe the site's actual slide/canvas geometry; never turn pages for the user. */
(()=>{
  "use strict";
  if(globalThis.ComicKadoReader?.version===2)return;
  globalThis.ComicKadoReader?.dispose?.();
  const events=new AbortController();let gesture=null;
  const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
  const area=(r,v)=>Math.max(0,Math.min(r.x+r.width,v.x+v.width)-Math.max(r.x,v.x))*Math.max(0,Math.min(r.y+r.height,v.y+v.height)-Math.max(r.y,v.y));
  function wait(message='正在等待カドコミ翻頁動畫完成…'){const error=Error(message);error.readerMoving=true;throw error;}
  const moving=n=>(n?.getAnimations?.()||[]).some(a=>a.playState==='running'&&a.effect?.getKeyframes?.().some(f=>Object.keys(f).some(k=>/^(transform|translate|left|right|top|bottom|width|height)$/.test(k))));
  const contents=root=>[...root.querySelectorAll('canvas[mode]')].filter(n=>n.closest('[data-type="contents"]'));
  document.addEventListener('pointerdown',e=>{if(e.isPrimary&&e.button===0&&e.target.closest?.('.splide')&&!e.target.closest('button,a,input,select,textarea')&&!e.composedPath().some(n=>n?.dataset?.comicReader))gesture=e.pointerId;},{capture:true,signal:events.signal});
  for(const type of ['pointerup','pointercancel'])document.addEventListener(type,e=>{if(e.pointerId===gesture)gesture=null;},{capture:true,signal:events.signal});
  window.addEventListener('blur',()=>{gesture=null;},{signal:events.signal});
  function current(){
    const route=ComicKadoMeta.parse(location.href);if(!route?.episode)throw Error('已離開カドコミ閱讀頁。');
    const screen={x:0,y:0,width:innerWidth,height:innerHeight};
    const roots=[...document.querySelectorAll('.splide')].filter(n=>{const r=rect(n);return contents(n).length&&r.width>=128&&r.height>=128&&area(r,screen)>0&&getComputedStyle(n).visibility!=='hidden';});
    const root=roots[0],track=root?.querySelector('.splide__track'),list=root?.querySelector('.splide__list');
    if(!track||!list)wait('正在等待カドコミ閱讀器載入…');
    const viewport=rect(track);if(viewport.width<128||viewport.height<128)wait('カドコミ閱讀範圍尚未就緒。');
    if(gesture!==null||moving(list)||moving(root))wait();
    const canvases=contents(root),slides=[...list.children].filter(n=>n.matches('.splide__slide'));
    if(!canvases.length||canvases.length>10000)wait('正在等待カドコミ頁面排列完成…');
    const vertical=canvases[0].getAttribute('mode')==='vertical',groups=[],slideGroups=new Map();
    for(const slide of slides){
      const paper=contents(slide);if(!paper.length)continue;
      const r=rect(slide),group=paper.map(canvas=>{
        const c=rect(canvas),center=(c.x+c.width/2-r.x)/r.width;
        return {index:canvases.indexOf(canvas),slot:vertical||c.width>r.width*.6||Math.abs(center-.5)<.05?'center':center<.5?'left':'right'};
      });
      if(group.length>2)throw Error('此カドコミ跨頁版面尚未支援。');
      groups.push(group);slideGroups.set(slide,groups.length);
    }
    const active=slides.find(n=>n.classList.contains('is-active'));
    if(!active)wait('正在等待カドコミ閱讀位置…');
    const position=slideGroups.get(active);if(!position)throw Error('目前是章節附加頁，請翻到漫畫內容後再翻譯。');
    const activeRect=rect(active),mode=vertical?'vertical':groups.some(g=>g.length===2)?'spread':'single';
    if(mode==='spread'&&(Math.abs(activeRect.x-viewport.x)>2||Math.abs(activeRect.width-viewport.width)>2))wait();
    const nodes=groups[position-1].map(p=>({index:p.index,node:canvases[p.index],rect:rect(canvases[p.index])}));
    if(nodes.some(p=>p.rect.width<16||p.rect.height<16||!p.node.width||!p.node.height))wait('正在等待カドコミ頁圖載入…');
    if(mode==='single'&&Math.abs(nodes[0].rect.x+nodes[0].rect.width/2-viewport.x-viewport.width/2)>2)wait();
    const fingerprints=nodes.map(({node,index})=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=8;const pen=canvas.getContext('2d');pen.drawImage(node,0,0,8,8);const pixels=pen.getImageData(0,0,8,8).data;
      if(!pixels.some((v,i)=>i%4===3&&v>0))wait('正在等待カドコミ頁圖載入…');
      return index+':'+node.width+':'+node.height+':'+Array.from(pixels).join(',');
    });
    const bounds=vertical?nodes[0].rect:viewport;
    // Vertical paper heights may differ. Compare/prefetch in the fixed reader
    // viewport space, while native overlays still use each actual paper rect.
    const dpr=Math.min(2,devicePixelRatio||1),canonical=vertical?viewport:bounds,width=Math.round(canonical.width*dpr),height=Math.round(canonical.height*dpr);
    if(width<128||height<128||width>8192||height>8192||width*height>20_000_000)throw Error('カドコミ畫面尺寸超出支援範圍，請先恢復一般縮放。');
    let image_size='width:1284',native_size='';
    const episodeId=ComicKadoMeta.read(document,location.href)?.episodeId;
    for(const entry of performance.getEntriesByType('resource')){
      try{const u=new URL(entry.name);const size=u.searchParams.get('imageSizeType');if(u.origin===location.origin&&u.pathname==='/api/contents/viewer'&&(!episodeId||u.searchParams.get('episodeId')===episodeId)&&/^width:[1-9][0-9]{2,3}$/.test(size||'')){image_size=size;if(nodes.some(p=>p.node.width===Number(size.slice(6))))native_size=size;}}catch{}
    }
    image_size=native_size||image_size;
    const color=getComputedStyle(track).backgroundColor,background=color&&color!=='transparent'&&!/^rgba\([^)]*,\s*0\)$/.test(color)?color:'white';
    const surfaces=nodes.map(p=>({index:p.index,rect:p.rect,clip:viewport}));
    return {nodes,position,rect:bounds,width,height,background,surfaces,layout:{mode,groups,image_size,pixel_ratio:dpr,viewport:{width:canonical.width,height:canonical.height}},
      fingerprint:[route.episode,mode,...fingerprints,...Object.values(viewport),...surfaces.flatMap(p=>Object.values(p.rect))].join('|')};
  }
  const key=s=>[s.position,s.fingerprint,s.width,s.height,...Object.values(s.rect)].join('|');
  async function frame(){
    let state;
    for(let i=0;i<16;i++){
      try{const a=current();await new Promise(r=>setTimeout(r,100));const b=current();if(key(a)===key(b)){state=b;break;}}catch(e){if(!e.readerMoving)throw e;}
      await new Promise(r=>setTimeout(r,50));
    }
    if(!state)throw Error('カドコミ畫面仍在載入或移動，請等畫面穩定後再翻譯。');
    const canvas=document.createElement('canvas');canvas.width=state.width;canvas.height=state.height;
    const pen=canvas.getContext('2d');pen.fillStyle=state.background;pen.fillRect(0,0,canvas.width,canvas.height);
    for(const p of state.nodes){const r=p.rect,b=state.rect;pen.drawImage(p.node,(r.x-b.x)*canvas.width/b.width,(r.y-b.y)*canvas.height/b.height,r.width*canvas.width/b.width,r.height*canvas.height/b.height);}
    const image=canvas.toDataURL('image/png');canvas.width=canvas.height=0;if(image.length>16*1024*1024)throw Error('カドコミ畫面過大。');
    const bitmap=await createImageBitmap(await(await fetch(image)).blob()),thumbnail=new OffscreenCanvas(96,64),brush=thumbnail.getContext('2d');try{brush.drawImage(bitmap,0,0,96,64);}finally{bitmap.close();}
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(image));
    if(key(current())!==key(state))throw Error('閱讀畫面已變更，正在等待目前頁面…');
    const {nodes,...metadata}=state;
    return {...metadata,image,native_pages:true,page_fingerprints:state.nodes.map(p=>ComicPageFingerprint.create(p.node,p.index)),sample:Array.from(brush.getImageData(0,0,96,64).data),hash:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
  }
  globalThis.ComicKadoReader={version:2,current,frame,dispose:()=>events.abort()};
})();
