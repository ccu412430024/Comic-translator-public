/* Read the actual reader surface and wait for motion, not an assumed screen center. */
(()=>{
  "use strict";
  const VERSION=3;
  if(globalThis.ComicIchicomiReader?.version===VERSION)return;
  globalThis.ComicIchicomiReader?.dispose?.();
  const events=new AbortController();let gesture=null;
  const overlap=(r,v)=>Math.max(0,Math.min(v.x+v.width,r.right)-Math.max(v.x,r.x))*Math.max(0,Math.min(v.y+v.height,r.bottom)-Math.max(v.y,r.y));
  function waiting(message="正在等待一迅プラス翻頁動畫完成…") {const error=new Error(message);error.readerMoving=true;throw error;}
  function moving(node){
    return (node?.getAnimations?.()||[]).some(animation=>animation.playState==="running"&&animation.effect?.getKeyframes?.().some(frame=>Object.keys(frame).some(key=>/^(transform|translate|left|right|top|bottom|width|height|marginLeft|marginRight|offsetDistance)$/.test(key))));
  }
  document.addEventListener('pointerdown',event=>{
    const surface=document.querySelector('.js-horizontal-viewer,.js-vertical-viewer');
    if(event.isPrimary&&event.button===0&&event.composedPath().includes(surface)&&!event.composedPath().some(node=>node?.dataset?.comicReader)&&!event.target.closest?.('a,button,input,select,textarea'))gesture=event.pointerId;
  },{capture:true,signal:events.signal});
  for(const type of ['pointerup','pointercancel'])document.addEventListener(type,event=>{if(event.pointerId===gesture)gesture=null;},{capture:true,signal:events.signal});
  window.addEventListener('blur',()=>{gesture=null;},{signal:events.signal});
  function current(){
    const product=ComicIchicomiImage.product(),viewer=document.querySelector('.js-viewer-content'),structure=product.pageStructure;
    if(!viewer)waiting("正在等待一迅プラス閱讀器載入…");
    const surface=viewer.closest('.js-horizontal-viewer,.js-vertical-viewer')||viewer.parentElement,viewport=surface.getBoundingClientRect();
    if(viewport.width<128||viewport.height<128)waiting("一迅プラス畫面尺寸尚未就緒。");
    if(gesture!==null||moving(viewer)||moving(surface))waiting();
    const expanded=ComicIchicomiImage.pages(structure),areas=[...viewer.children].filter(n=>n.matches('.js-page-area'));
    if(areas.length!==expanded.length)waiting("正在等待一迅プラス頁面排列完成…");
    const mode=structure.readingDirection==="ttb"||viewer.closest('.scroll-vertical')?"vertical":viewer.classList.contains('is-spread')?"spread":"single";
    const screen={x:Math.max(0,viewport.x),y:Math.max(0,viewport.y),width:Math.max(0,Math.min(innerWidth,viewport.right)-Math.max(0,viewport.x)),height:Math.max(0,Math.min(innerHeight,viewport.bottom)-Math.max(0,viewport.y))};
    const records=expanded.map((p,i)=>{const node=areas[i],image=node.querySelector('.js-page-image');return {...p,node,image,rect:node.getBoundingClientRect(),imageRect:image?.getBoundingClientRect()};});
    const visible=records.filter(p=>p.type==="main"&&p.imageRect?.width>=64&&p.imageRect.height>=64&&overlap(p.imageRect,screen)>4&&getComputedStyle(p.node).visibility!=="hidden").sort((a,b)=>overlap(b.imageRect,screen)-overlap(a.imageRect,screen));
    if(!visible.length){
      if(records.some(p=>p.type==="main"&&overlap(p.rect,screen)>viewport.width*screen.height*.15))waiting("正在等待一迅プラス漫畫圖片載入…");
      throw new Error("目前是廣告或附加頁，請先翻到漫畫內容再開始翻譯。");
    }
    const best=visible[0],groups=ComicIchicomiImage.groups(structure,mode),position=groups.findIndex(group=>group.some(p=>p.index===best.index))+1,group=groups[position-1];
    if(!position)throw new Error("尚未找到目前的漫畫頁序。");
    const complete=record=>{
      const r=record?.imageRect;if(!r||r.width<=0)return false;
      return Math.max(0,Math.min(viewport.right,r.right)-Math.max(viewport.x,r.x))/Math.min(r.width,viewport.width)>=.97;
    };
    const members=group.map(page=>records.find(p=>p.index===page.index));
    if(members.some(p=>!p.imageRect||p.imageRect.width<1))waiting("正在等待一迅プラス漫畫圖片載入…");
    if(mode!=="vertical"&&!members.every(complete)){
      const other=records.some(p=>p.type!=="main"&&overlap(p.rect,screen)>viewport.width*screen.height*.35);
      if(other)throw new Error("目前是廣告或附加頁，請先翻到漫畫內容再開始翻譯。");
      waiting();
    }
    if(mode!=="vertical"&&visible.some(p=>!group.some(member=>member.index===p.index)&&complete(p)))waiting();
    if(members.some(p=>moving(p.node)||moving(p.image)))waiting();
    const slots=mode==="spread"?best.span:1,imageRect=best.imageRect,imageWidth=imageRect.width/slots;
    const side=structure.readingDirection==="ltr"?best.slot:1-best.slot;
    const center=mode!=="spread"||best.span===2?(imageRect.x+imageRect.right)/2:side===0?imageRect.right:imageRect.x;
    const rect={x:viewport.x,y:best.rect.y,width:viewport.width,height:best.rect.height};
    const layout={mode,slot_ratio:imageWidth/rect.width,center_ratio:(center-rect.x)/rect.width};
    if(layout.slot_ratio<=0||layout.slot_ratio>1||layout.center_ratio<0||layout.center_ratio>1)throw new Error("目前漫畫超出閱讀區域，請先恢復完整頁面顯示。");
    const dpr=Math.min(2,devicePixelRatio||1),width=Math.round(rect.width*dpr),height=Math.round(rect.height*dpr);
    if(width<128||height<128||width*height>20_000_000)throw new Error("一迅プラス畫面尺寸尚未就緒。");
    const surfaces=members.map(p=>({index:p.index,rect:{x:p.imageRect.x,y:p.imageRect.y,width:p.imageRect.width,height:p.imageRect.height}}));
    return {product,group,position,rect,width,height,surfaces,background:'white',layout,fingerprint:[product.id,position,product.imageUrisDigest||"",mode,imageWidth,center,...surfaces.flatMap(p=>Object.values(p.rect))].join(':')};
  }
  const key=state=>[state.fingerprint,state.width,state.height,state.rect.x,state.rect.y,state.rect.width,state.rect.height].join('|');
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function settled(){
    const deadline=Date.now()+1800;let lastWait="";
    while(Date.now()<deadline){
      try{const before=current();await pause(100);const after=current();if(key(before)===key(after))return after;}
      catch(error){if(!error.readerMoving)throw error;lastWait=error.message;}
      await pause(50);
    }
    throw new Error(/載入|排列|尺寸/.test(lastWait)?"漫畫畫面尚未載入完成，請待閱讀器正常顯示後重新開始翻譯。":"閱讀器畫面仍在移動，請停止拖曳或翻頁後重新開始翻譯。");
  }
  async function frame(){
    const state=await settled(),{image,native_source}=await ComicIchicomiImage.render(state.product,state.group,{...state,include_native:true});
    const latest=current();if(key(latest)!==key(state))throw new Error("閱讀畫面已變更，正在等待頁面穩定…");
    const bitmap=await createImageBitmap(await(await fetch(image)).blob()),thumbnail=new OffscreenCanvas(96,64),pen=thumbnail.getContext('2d');try{pen.drawImage(bitmap,0,0,96,64);}finally{bitmap.close();}
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(image)),{product,group,...metadata}=state;
    return {...metadata,image,native_source,sample:Array.from(pen.getImageData(0,0,96,64).data),hash:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
  }
  globalThis.ComicIchicomiReader={version:VERSION,current,frame,dispose:()=>events.abort()};
})();
