/* Read-only page watcher. No synthetic input or navigation. */
(()=>{
  "use strict";
  if(globalThis.__comicReaderContent)return;
  globalThis.__comicReaderContent=true;
  let run="",host=null,root=null,layer=null,toggle=null,panel=null,timer=null,busy=false,shown="",lastHash="",lastInfo=null,lastError="",errorAt=0;
  const css=`:host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;font:13px/1.4 'Microsoft JhengHei',sans-serif}canvas{position:fixed;pointer-events:none}`;
  function mount(){
    if(host?.isConnected){panel?.refreshMount();return;}
    host=document.createElement("div");host.dataset.comicReader=ComicReaders.match(location.href)?.id||"reader";root=host.attachShadow({mode:"closed"});const sheet=new CSSStyleSheet();sheet.replaceSync(css);root.adoptedStyleSheets=[sheet];
    (document.fullscreenElement||document.documentElement).append(host);
    const stopReading=event=>{event?.stopPropagation();chrome.runtime.sendMessage({type:"comic:reader:stop",run_id:run}).catch(()=>{});clear();};
    panel=ComicFloatingPanel.create({root,host,onClose:stopReading,closeLabel:"停止自動翻譯並關閉"});
    toggle=document.createElement("button");toggle.textContent="顯示原文";toggle.hidden=true;toggle.onclick=()=>{if(layer){layer.hidden=!layer.hidden;toggle.textContent=layer.hidden?"顯示譯文":"顯示原文";}};
    const stop=document.createElement("button");stop.textContent="停止自動翻譯";stop.onclick=stopReading;
    panel.actions.append(toggle,stop);
  }
  function clear(){clearInterval(timer);timer=null;panel?.dispose();panel=null;host?.remove();host=root=layer=toggle=null;shown=lastHash="";lastInfo=null;run="";}
  function text(value){mount();panel.status(value);}
  function paint(bitmap,rect,metrics,surfaces){layer?.remove();layer=globalThis.ComicNativeLayer?.paint(bitmap,metrics?.native_resolution,surfaces);
    if(!layer){layer=document.createElement("canvas");layer.width=bitmap.width;layer.height=bitmap.height;layer.getContext("2d").drawImage(bitmap,0,0);Object.assign(layer.style,{left:rect.x+"px",top:rect.y+"px",width:rect.width+"px",height:rect.height+"px"});}root.prepend(layer);}
  const geometry=state=>[state.position,state.width,state.height,state.rect.x,state.rect.y,state.rect.width,state.rect.height].join(":");
  const stateKey=state=>geometry(state)+":"+state.fingerprint;
  function discard(){layer?.remove();layer=null;if(toggle)toggle.hidden=true;shown=lastHash="";lastInfo=null;}
  function changed(){discard();text("正在確認翻頁後的畫面…");}
  async function probe(){
    if(busy||!run||document.hidden)return;busy=true;const id=run;
    try{
      const state=ComicReader.current(),key=stateKey(state);
      if(lastInfo?.key!==key){
        discard();const frame=await ComicReader.frame();if(id!==run)return;
        const after=ComicReader.current();
        // Capture can settle on another page while awaiting image decode. Do
        // not permanently associate that frame with the earlier observed key.
        if(stateKey(after)!==key||geometry(frame)!==geometry(after)){changed();return;}
        lastInfo={key,frame};
        chrome.runtime.sendMessage({type:"comic:reader:diagnostic",run_id:id,phase:"observe",position:frame.position}).catch(()=>{});
      }
      if(id!==run)return;
      const frame=lastInfo.frame;
      if(layer&&!layer.dataset.nativePages)Object.assign(layer.style,{left:frame.rect.x+"px",top:frame.rect.y+"px",width:frame.rect.width+"px",height:frame.rect.height+"px"});
      if(lastHash!==frame.hash){layer?.remove();layer=null;toggle.hidden=true;shown="";lastHash=frame.hash;}
      const result=await chrome.runtime.sendMessage({type:"comic:reader:page",run_id:id,page_id:String(frame.position),frame_hash:frame.hash,width:frame.width,height:frame.height,sample:frame.sample,native_pages:frame.native_pages===true,page_fingerprints:frame.page_fingerprints,shown});
      if(id!==run)return;
      if(stateKey(ComicReader.current())!==key){changed();return;}
      if(result?.text)text(result.text);
      if(result?.stopped){clearInterval(timer);timer=null;}
      if(result?.image&&result.job_id!==shown){
        const bitmap=await createImageBitmap(await (await fetch(result.image)).blob());
        try{
          const now=await ComicReader.frame();if(id!==run)return;
          const latest=ComicReader.current();
          if(now.hash!==frame.hash||stateKey(latest)!==key||geometry(now)!==geometry(latest)){changed();return;}
          paint(bitmap,now.rect,result.metrics,now.surfaces||globalThis.ComicNativeLayer?.fromRegions(result.surface_regions,now.rect));shown=result.job_id;toggle.hidden=false;toggle.textContent="顯示原文";
          chrome.runtime.sendMessage({type:"comic:reader:diagnostic",run_id:id,phase:"display",position:frame.position,job_id:shown}).catch(()=>{});
        }finally{bitmap.close();}
      }
    }catch(error){
      if(id!==run)return;discard();
      const message=String(error.message||"正在等待閱讀器畫面載入…").slice(0,300);if(panel)panel.status(message);
      if(lastError!==message||Date.now()-errorAt>15000){lastError=message;errorAt=Date.now();chrome.runtime.sendMessage({type:"comic:reader:diagnostic",run_id:id,error:message}).catch(()=>{});}
    }
    finally{busy=false;}
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(sender.id!==chrome.runtime.id)return;
    if(message.type==="comic:reader:prepare"){
      clear();run=message.run_id;text("正在取得本頁與後續圖片，不會切換閱讀位置…");
      ComicReader.frame().then(frame=>reply({frame,book_ref:ComicReader.reference()}),error=>{text(error.message);reply({error:error.message});});return true;
    }
    if(message.type==="comic:reader:watch"&&message.run_id===run){clearInterval(timer);timer=setInterval(probe,650);reply({ok:true});return;}
    if(message.type==="comic:reader:clear"){clear();reply({ok:true});return;}
    if(message.type==="comic:reader:status"&&message.run_id===run){text(message.text);reply({ok:true});}
  });
})();
