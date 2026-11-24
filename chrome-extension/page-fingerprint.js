/* Native paper content, independent of carousel placement and display scaling. */
(()=>{
  if(globalThis.ComicPageFingerprint)return;
  function create(image,index){
    const canvas=new OffscreenCanvas(32,48),pen=canvas.getContext('2d');
    pen.fillStyle='white';pen.fillRect(0,0,32,48);
    pen.drawImage(image,0,0,32,48);
    const pixels=pen.getImageData(0,0,32,48).data;
    return {index,width:image.width,height:image.height,rgba:btoa(String.fromCharCode(...pixels))};
  }
  globalThis.ComicPageFingerprint={create};
})();
