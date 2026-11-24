/* Independent rendering of page resources already supplied to this reader.
 * No viewer code, account actions, image URLs or image bytes are persisted.
 */
(()=>{
  "use strict";
  if(globalThis.ComicIchicomiImage?.version===3)return;
  const valid=id=>typeof id==="string"&&/^[1-9]\d{0,19}$/.test(id),images=new Map(),pending=new Map();let bytes=0;
  function product(doc=document){
    let value;try{value=JSON.parse(doc.querySelector('#episode-json')?.dataset.value||"{}").readableProduct;}catch{}
    const id=location.pathname.match(/^\/episode\/([1-9]\d{0,19})\/?$/)?.[1];
    if(location.hostname!=="ichicomi.com"||!id||value?.id!==id||!valid(value.series?.id))throw new Error("請等待一迅プラス章節載入後再翻譯。");
    const structure=value.pageStructure;
    if(!structure||!Array.isArray(structure.pages)||!structure.pages.some(p=>p.type==="main"))throw new Error("此章節尚未提供可讀圖片，請先確認網站能正常閱讀。");
    if(structure.pages.length>10000||!["rtl","ltr","ttb"].includes(structure.readingDirection)||![undefined,"baku","usagi"].includes(structure.choJuGiga))throw new Error("一迅プラス閱讀格式尚未支援。");
    return value;
  }
  function pages(structure){
    // Account for a cover blank, hidden advertisements and full-width spreads.
    const visible=structure.pages.filter(p=>p.hide!=="spread"),first=visible.findIndex(p=>p.type==="main");
    const insert=structure.readingDirection!=="ttb"&&structure.startPosition&&Math.abs(((structure.startPosition==="latter"?1:0)-first)%2)===1?structure.pages.findIndex(p=>p.hide!=="spread"):-1;
    const result=[];let slot=0;
    for(let index=0;index<structure.pages.length;index++){
      if(index===insert){result.push({type:"blank",index:null,screen:Math.floor(slot/2),slot:slot%2});slot++;}
      const p=structure.pages[index],span=p.align==="center"?2:1,screen=p.hide==="spread"?null:Math.floor(slot/2);
      result.push({...p,index,screen,slot:slot%2,span});if(screen!==null)slot+=span;
    }
    return result;
  }
  function groups(structure,mode){
    const expanded=pages(structure);if(mode!=="spread")return expanded.filter(p=>p.type==="main").map(p=>[p]);
    const groups=new Map();for(const p of expanded)if(p.type==="main"&&p.screen!==null){if(!groups.has(p.screen))groups.set(p.screen,[]);groups.get(p.screen).push(p);}
    return [...groups.values()];
  }
  function source(page){
    let url;try{url=new URL(page.src);}catch{throw new Error("一迅プラス圖片來源無效。");}
    if(url.origin!=="https://cdn-img.ichicomi.com"||url.username||url.password||!url.pathname.startsWith('/'))throw new Error("一迅プラス圖片來源尚未支援。");
    if(![page.width,page.height].every(n=>Number.isInteger(n)&&n>0)||page.width*page.height>20_000_000)throw new Error("一迅プラス圖片尺寸無效。");
    return url.href;
  }
  async function load(page,method){
    const url=source(page),key=[url,page.width,page.height,method].join('|');
    if(images.has(key)){const item=images.get(key);images.delete(key);images.set(key,item);return item;}
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      const response=await fetch(url,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw new Error(`一迅プラス圖片載入失敗（HTTP ${response.status}）。`);
      const blob=await response.blob();if(blob.size>16*1024*1024)throw new Error("一迅プラス圖片過大。");
      const bitmap=await createImageBitmap(blob);
      try{
        if(bitmap.width!==page.width||bitmap.height!==page.height)throw new Error("一迅プラス圖片尺寸與本章資料不符。");
        const canvas=document.createElement('canvas');canvas.width=page.width;canvas.height=page.height;const pen=canvas.getContext('2d');pen.imageSmoothingEnabled=false;pen.drawImage(bitmap,0,0);
        // Public GigaViewer baku pages transpose a 4×4, 8-pixel-aligned grid.
        // The uncovered right/bottom edges retain their original pixels.
        if(method==="baku"){
          const w=Math.floor(page.width/32)*8,h=Math.floor(page.height/32)*8;
          if(w&&h)for(let y=0;y<4;y++)for(let x=0;x<4;x++)pen.drawImage(bitmap,y*w,x*h,w,h,x*w,y*h,w,h);
        }
        images.set(key,canvas);bytes+=canvas.width*canvas.height*4;
        while(images.size>1&&(images.size>10||bytes>80*1024*1024)){const dropKey=images.keys().next().value,drop=images.get(dropKey);images.delete(dropKey);bytes-=drop.width*drop.height*4;drop.width=drop.height=0;}
        return canvas;
      }finally{bitmap.close();}
    })();pending.set(key,task);try{return await task;}finally{pending.delete(key);}
  }
  async function render(product,group,input){
    if(!group?.length||group.length>2||![input.width,input.height].every(n=>Number.isInteger(n)&&n>=128)||input.width*input.height>20_000_000)throw new Error("一迅プラス畫面尺寸無效。");
    const canvas=document.createElement('canvas');canvas.width=input.width;canvas.height=input.height;const pen=canvas.getContext('2d');pen.fillStyle='white';pen.fillRect(0,0,canvas.width,canvas.height);
    const regions=[],nativeItems=[],layout=input.layout;
    if(!["spread","single","vertical"].includes(layout?.mode)||typeof layout.slot_ratio!=="number"||!Number.isFinite(layout.slot_ratio)||layout.slot_ratio<=0||layout.slot_ratio>1)throw new Error("一迅プラス畫面排法無效。");
    const center=layout.center_ratio??.5;
    if(typeof center!=="number"||!Number.isFinite(center)||center<0||center>1)throw new Error("一迅プラス畫面對位無效。");
    for(const page of group){
      const image=await load(page,product.pageStructure.choJuGiga),span=layout.mode==="spread"?page.span:1,w=canvas.width*layout.slot_ratio*span;
      const side=product.pageStructure.readingDirection==="ltr"?page.slot:1-page.slot;
      const x=span===2?canvas.width*center-w/2:layout.mode==="spread"?canvas.width*center+(side===0?-w:0):canvas.width*center-w/2,h=w*page.height/page.width;
      pen.drawImage(image,x,0,w,h);const clamp=(n,total)=>Math.max(0,Math.min(1,n/total));
      regions.push({index:page.index,bbox:[clamp(x,canvas.width),0,clamp(x+w,canvas.width),clamp(h,canvas.height)]});
      nativeItems.push({index:page.index,image,order:x});
    }
    const image=canvas.toDataURL('image/png');canvas.width=canvas.height=0;if(image.length>16*1024*1024)throw new Error("一迅プラス畫面過大。");
    const native_source=input.include_native?ComicNativeSource.pack(nativeItems.sort((a,b)=>a.order-b.order)):undefined;
    return {image,regions,native_source};
  }
  globalThis.ComicIchicomiImage={version:3,product,pages,groups,source,load,render,status:()=>({decoded_images:images.size,image_bytes:bytes})};
})();
