/* Paint every native page at its actual reader rect, with a 1:1 atlas crop. */
(()=>{
  "use strict";
  if(globalThis.ComicNativeLayer?.version===2)return;
  // Regions stay relative to the calibrated viewport. Resolve against its latest
  // CSS rect so fractional page positions survive zoom and fullscreen changes.
  function fromRegions(regions,viewport){
    if(!Array.isArray(regions)||!viewport)return undefined;
    const {x,y,width,height}=viewport;
    if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0)throw new Error("閱讀器顯示範圍無效。");
    return regions.map(({index,bbox})=>{
      if(!Number.isInteger(index)||!Array.isArray(bbox)||bbox.length!==4||!bbox.every(Number.isFinite)||bbox[2]<=bbox[0]||bbox[3]<=bbox[1])throw new Error("閱讀器頁面位置無效。");
      return {index,rect:{x:x+bbox[0]*width,y:y+bbox[1]*height,width:(bbox[2]-bbox[0])*width,height:(bbox[3]-bbox[1])*height},clip:viewport};
    });
  }
  function paint(bitmap,metadata,surfaces){
    if(metadata?.policy!=="native-pages-v1")return null;
    if(!Array.isArray(surfaces)||!Array.isArray(metadata.pages)||!metadata.pages.length)throw new Error("原始頁圖無法對應目前版面，請重新開始翻譯。");
    const layer=document.createElement('div');layer.dataset.nativePages='true';
    for(const page of metadata.pages){
      const surface=surfaces.find(p=>p.index===page.index),box=page.bbox;
      if(!surface||!Array.isArray(box)||box.length!==4||!box.every(Number.isInteger))throw new Error("原始頁圖無法對應目前版面。");
      const [x1,y1,x2,y2]=box,r=surface.rect;
      if(x1<0||y1<0||x2>bitmap.width||y2>bitmap.height||x2<=x1||y2<=y1||![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.width<=0||r.height<=0)throw new Error("原始頁圖範圍無效。");
      const canvas=document.createElement('canvas');canvas.width=x2-x1;canvas.height=y2-y1;
      const pen=canvas.getContext('2d');pen.imageSmoothingEnabled=false;
      pen.drawImage(bitmap,x1,y1,x2-x1,y2-y1,0,0,x2-x1,y2-y1);
      Object.assign(canvas.style,{position:'fixed',pointerEvents:'none',left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'});
      if(surface.clip){
        const c=surface.clip;
        if(![c.x,c.y,c.width,c.height].every(Number.isFinite)||c.width<=0||c.height<=0)throw new Error("閱讀器裁切範圍無效。");
        canvas.style.clipPath=`inset(${Math.max(0,c.y-r.y)}px ${Math.max(0,r.x+r.width-c.x-c.width)}px ${Math.max(0,r.y+r.height-c.y-c.height)}px ${Math.max(0,c.x-r.x)}px)`;
      }
      layer.append(canvas);
    }
    return layer;
  }
  globalThis.ComicNativeLayer={version:2,paint,fromRegions};
})();
