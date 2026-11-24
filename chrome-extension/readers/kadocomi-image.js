/* Fetch only the current authorized reader's normal image resources. */
(()=>{
  "use strict";
  if(globalThis.ComicKadoImage?.version===2)return;
  const images=new Map();let cached=null,pending=null,loaded=0;
  const reference=()=>{const r=ComicKadoMeta.parse(location.href);return r?.episode?'kadocomi:episode:'+r.episode:'';};
  function restore(bytes,mode,hash){
    if(mode==='raw')return new Uint8Array(bytes);
    if(mode!=='xor'||typeof hash!=='string'||!/^[a-f0-9]{16,256}$/i.test(hash))throw Error('カドコミ的圖片格式尚未支援。');
    const key=Uint8Array.from(hash.slice(0,16).match(/../g),s=>parseInt(s,16)),result=new Uint8Array(bytes.length);
    for(let i=0;i<bytes.length;i++)result[i]=bytes[i]^key[i%key.length];
    return result;
  }
  async function episode(layout){
    const ref=reference(),size=layout?.image_size||'width:1284';
    if(!ref||!/^width:[1-9][0-9]{2,3}$/.test(size))throw Error('カドコミ閱讀資料尚未就緒。');
    if(cached?.ref===ref&&cached.size===size&&Date.now()<cached.expires)return cached;
    if(pending?.ref===ref&&pending.size===size)return pending.task;
    const task=(async()=>{
      let meta=ComicKadoMeta.read(document,location.href);
      if(!meta?.episodeId){
        const response=await fetch(location.pathname+location.search,{credentials:'same-origin',signal:AbortSignal.timeout(15000)});
        if(!response.ok)throw Error('カドコミ章節仍在切換，請稍後重試。');
        meta=ComicKadoMeta.read(new DOMParser().parseFromString(await response.text(),'text/html'),location.href);
      }
      if(!meta?.episodeId||!meta.work)throw Error('尚未取得目前カドコミ章節的公開資料。');
      const query=new URLSearchParams({episodeId:meta.episodeId,imageSizeType:size});
      const response=await fetch('/api/contents/viewer?'+query,{credentials:'same-origin',signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error(`カドコミ閱讀資料無法取得（HTTP ${response.status}），請先確認本話可正常閱讀。`);
      const value=await response.json();
      if(reference()!==ref)throw Error('閱讀章節已變更。');
      if(!Array.isArray(value.manuscripts)||!value.manuscripts.length||value.manuscripts.length>10000)throw Error('此章節尚未提供可閱讀的頁圖。');
      const seen=new Set(),pages=value.manuscripts.map((p,index)=>{
        if(!Number.isInteger(p.page)||p.page<1||seen.has(p.page)||p.page!==index+1||![p.width,p.height].every(n=>Number.isInteger(n)&&n>=16&&n<=8192)||p.width*p.height>20_000_000)throw Error('カドコミ原始頁序或尺寸無效。');
        seen.add(p.page);return {...p,index};
      });
      const until=Date.parse(value.expiresAt),expires=Math.min(Date.now()+120000,Number.isFinite(until)?until-5000:Infinity);
      cached={ref,size,pages,meta,order:ComicKadoMeta.order(meta),expires};return cached;
    })();pending={ref,size,task};try{return await task;}finally{if(pending?.task===task)pending=null;}
  }
  async function load(page){
    let u;try{u=new URL(page.drmImageUrl);}catch{throw Error('カドコミ圖片來源無效。');}
    if(u.protocol!=='https:'||u.hostname!=='cdn.comic-walker.com'||u.port||u.username||u.password)throw Error('カドコミ圖片來源尚未支援。');
    const key=u.href+':'+page.drmMode+':'+page.drmHash;
    if(images.has(key)){const value=images.get(key);images.delete(key);images.set(key,value);return value;}
    if(!['raw','xor'].includes(page.drmMode))throw Error('カドコミ的圖片格式尚未支援。');
    const response=await fetch(u.href,{credentials:'omit',signal:AbortSignal.timeout(20000)});
    if(!response.ok){cached=null;throw Error(`カドコミ圖片載入失敗（HTTP ${response.status}），稍後會重新取得閱讀資料。`);}
    const data=new Uint8Array(await response.arrayBuffer());if(data.length>12*1024*1024)throw Error('カドコミ頁圖過大。');
    let bitmap;try{bitmap=await createImageBitmap(new Blob([restore(data,page.drmMode,page.drmHash)]));}catch{throw Error('カドコミ頁圖尚未能正常還原，請稍後重試。');}
    try{
      if(bitmap.width!==page.width||bitmap.height!==page.height)throw Error('カドコミ頁圖尺寸與章節資料不符。');
      const canvas=document.createElement('canvas');canvas.width=page.width;canvas.height=page.height;canvas.getContext('2d').drawImage(bitmap,0,0);
      images.set(key,canvas);loaded++;while(images.size>12){const oldest=images.keys().next().value,drop=images.get(oldest);images.delete(oldest);drop.width=drop.height=0;}
      return canvas;
    }finally{bitmap.close();}
  }
  function groups(layout,total){
    const result=layout?.groups;
    if(!['spread','single','vertical'].includes(layout?.mode)||!Array.isArray(result)||!result.length||result.length>10000)throw Error('カドコミ閱讀版面無效。');
    const seen=new Set();
    for(const group of result){
      if(!Array.isArray(group)||group.length<1||group.length>2||layout.mode!=='spread'&&group.length!==1)throw Error('カドコミ跨頁資料無效。');
      for(const p of group){if(!Number.isInteger(p.index)||p.index<0||p.index>=total||seen.has(p.index)||!['left','right','center'].includes(p.slot))throw Error('カドコミ版面與原始頁序未能對應。');seen.add(p.index);}
      if(group.length===2&&(new Set(group.map(p=>p.slot)).size!==2||group.some(p=>p.slot==='center')))throw Error('カドコミ跨頁位置無效。');
    }
    if(seen.size!==total||[...seen].some((n,i)=>n!==i))throw Error('カドコミ版面與原始頁序未能對應。');
    return result;
  }
  async function render(data,group,input){
    const canvas=document.createElement('canvas');canvas.width=input.width;canvas.height=input.height;
    const pen=canvas.getContext('2d');pen.fillStyle=input.background||'white';pen.fillRect(0,0,canvas.width,canvas.height);
    const regions=[],surface_regions=[],native=[],page_fingerprints=[];
    for(const item of group){
      const image=await load(data.pages[item.index]);let r;
      if(input.layout.mode==='vertical')r={x:0,y:0,width:canvas.width,height:canvas.height};
      else{
        const box={x:item.slot==='right'?canvas.width/2:0,y:0,width:item.slot==='center'?canvas.width:canvas.width/2,height:canvas.height};
        const scale=Math.min(box.width/image.width,box.height/image.height),width=image.width*scale,height=image.height*scale;
        r={x:box.x+(item.slot==='left'?box.width-width:item.slot==='center'?(box.width-width)/2:0),y:(canvas.height-height)/2,width,height};
        const ratio=input.layout.pixel_ratio||1;
        if(!Number.isFinite(ratio)||ratio<.25||ratio>4)throw Error('カドコミ顯示比例無效。');
        // The responsive reader uses CSS subpixels and whole-pixel centering
        // for its single-page carousel. Match that grid before taking samples.
        const css=n=>Math.floor(n/ratio*64)/64*ratio;
        r.width=css(r.width);r.height=css(r.height);
        if(input.layout.mode==='single')r.x=Math.floor((canvas.width-r.width)/ratio/2)*ratio;
      }
      // Use CSS dimensions before mapping into the rounded output canvas.
      // At fractional DPR, outputHeight / DPR is not the reader's CSS height.
      const viewport=input.layout.viewport;
      if(input.layout.mode!=='vertical'&&viewport&&[viewport.width,viewport.height].every(n=>Number.isFinite(n)&&n>=128&&n<=8192)){
        const box={x:item.slot==='right'?viewport.width/2:0,y:0,width:item.slot==='center'?viewport.width:viewport.width/2,height:viewport.height};
        const scale=Math.min(box.width/image.width,box.height/image.height),q=n=>Math.floor(n*64)/64;
        const w=q(image.width*scale),h=q(image.height*scale);
        let x=item.slot==='left'?box.x+box.width-w:item.slot==='center'?(box.width-w)/2:box.x;
        if(input.layout.mode==='single')x=Math.floor(x);
        r={x:x*canvas.width/viewport.width,y:(box.height-h)/2*canvas.height/viewport.height,width:w*canvas.width/viewport.width,height:h*canvas.height/viewport.height};
      }
      pen.drawImage(image,r.x,r.y,r.width,r.height);
      const bbox=[r.x/canvas.width,r.y/canvas.height,(r.x+r.width)/canvas.width,(r.y+r.height)/canvas.height];
      regions.push({index:item.index,bbox});surface_regions.push({index:item.index,bbox});native.push({index:item.index,image,x:r.x});page_fingerprints.push(ComicPageFingerprint.create(image,item.index));
    }
    const image=canvas.toDataURL('image/png');canvas.width=canvas.height=0;if(image.length>16*1024*1024)throw Error('カドコミ預讀畫面過大。');
    const native_source=input.include_native?ComicNativeSource.pack(native.sort((a,b)=>a.x-b.x)):undefined;
    return {image,regions,surface_regions,native_pages:true,page_fingerprints,...(native_source?{native_source}:{})};
  }
  globalThis.ComicKadoImage={version:2,reference,episode,load,restore,groups,render,status:()=>({decoded_images:images.size,loaded_images:loaded})};
})();
