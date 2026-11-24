/* Shared native-pixel atlas. Adapters retain control of page ordering. */
(()=>{
  "use strict";
  if(globalThis.ComicNativeSource)return;
  function pack(items){
    if(!Array.isArray(items)||!items.length||items.length>2)throw new Error("原始頁圖數量無效。");
    const width=items.reduce((sum,p)=>sum+p.image.width,0),height=Math.max(...items.map(p=>p.image.height));
    if(![width,height].every(n=>Number.isInteger(n)&&n>=16&&n<=8192)||width*height>20_000_000)throw new Error("原始頁圖過大，請改為單頁顯示後再翻譯。");
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const pen=canvas.getContext('2d');pen.fillStyle='white';pen.fillRect(0,0,width,height);pen.imageSmoothingEnabled=false;
    const pages=[];let left=0;
    for(const {index,image}of items){
      pen.drawImage(image,left,0);pages.push({index,bbox:[left,0,left+image.width,image.height]});left+=image.width;
    }
    const image=canvas.toDataURL('image/png');canvas.width=canvas.height=0;
    if(image.length>16*1024*1024)throw new Error("原始頁圖過大，請改為單頁顯示後再翻譯。");
    return {image,pages};
  }
  globalThis.ComicNativeSource={pack};
})();
