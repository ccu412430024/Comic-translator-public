"use strict";
// Labels and decision-focused help shared by settings, tutorials and the popup.
globalThis.ComicUiHelp = (()=>{
  const entry=(label,summary,detail=summary)=>({label,summary,detail});
  const options={
    detection:{
      standard:entry("RT-DETR · 一般漫畫文字","適合多數對話框與正文，可先從這個選項開始。","文字偵測負責找出文字的位置。RT-DETR 同時參考文字框與氣泡；若常漏掉小字，可試試分塊版。"),
      tiled:entry("RT-DETR 分塊 · 加強小字","把畫面分區尋找文字，適合小字較多的頁面，等待通常較久。"),
      paddle:entry("PP-OCRv6 · 加強框外字","可嘗試尋找框外或較分散的文字，也較可能把背景認成文字。")},
    ocr:{
      base:entry("Manga-OCR · 日漫常用（預設）","日文漫畫的常用辨識模型，適合先用來閱讀。","OCR 負責讀出框內的日文，不負責翻譯。Manga-OCR 針對日漫文字設計；讀錯困難字時，可換其他辨識模型比較。"),
      nar:entry("NAR · 速度優先","辨識速度快，可用來比較大量對白；困難字仍可能讀錯。"),
      paddle:entry("Paddle · 困難文字比較","較耗資源、等待較久，可嘗試歪斜、變形或其他模型讀錯的字。")},
    cleaning:{
      standard:entry("氣泡優先＋LaMa（預設）","先清理純色氣泡，再修補其餘字跡，適合多數頁面。","消字會移除日文並補回背景。此方案先快速處理可確認的純色氣泡，其餘區域交給 LaMa；不是每個區域都需要執行修補模型。"),
      "comic-original":entry("Comic Translate 消字（AOT）","沿用 Comic Translate 的氣泡清理與 AOT 修補方式。","這是消字選項。若要連排版一起使用 Comic Translate 的方式，可按「套用 Comic Translate 組合」。實際速度與效果依圖片而異。"),
      "ctd-lama":entry("CTD 字跡＋LaMa","用 CTD 找出字跡，再由 LaMa 修補背景。","CTD 用來決定要擦除的位置，LaMa 用來補背景；較細的字跡範圍可能保留較多原畫，也可能留下沒抓到的筆畫。"),
      "ctd-aot":entry("CTD 字跡＋AOT","用 CTD 找出字跡，再由 AOT 修補背景。"),
      "hybrid-lama":entry("CTD 擴大範圍＋LaMa","涵蓋較多可能的殘字，也可能多擦到背景。","對應 CTD 混合遮罩：結合字跡偵測與框內影像規則，擴大消字範圍後由 LaMa 修補。漏字較多時可試用，複雜線稿可能被影響。"),
      "hybrid-aot":entry("CTD 擴大範圍＋AOT","擴大消字範圍後用 AOT 補背景，可與 LaMa 版本比較。","對應 CTD 混合遮罩。範圍較大有機會清除殘字，也可能影響原畫；AOT 與 LaMa 的修補效果依背景而異。")},
    layout:{
      contour:entry("氣泡輪廓排版（推薦）","依氣泡留白安排字體與換行，盡量讓繁體詞語保持完整。"),
      rectangle:entry("矩形排版","在文字框內安排譯文，規則較簡單。","以矩形範圍估計字級及換行，不貼合不規則氣泡輪廓。想比較版面或減少輪廓處理時可試用。"),
      "comic-original":entry("Comic Translate 排版（Qt）","使用 Comic Translate 的文字排版方式，適合做效果比較。"),
      sam:entry("SAM 氣泡輪廓 · 較耗資源","額外辨識氣泡形狀，再進行輪廓排版，較耗資源。","SAM 2.1 用來分割氣泡，不是翻譯模型。輪廓不適合時會改用一般輪廓排版；不保證每張圖都有改善。")},
    translator:{
      gemini:entry("Gemini · 圖像與上下文翻譯","結合畫面、辨識文字與已啟用的作品記憶，需要 Google 連線。","圖片、辨識文字及選用的上下文會送至 Google。費用與可用額度依你選擇的模型及帳戶。"),
      "google-web":entry("Google · 免金鑰試用","只翻譯辨識出的文字，方便試用，不使用作品記憶。","不需要 Gemini API 金鑰。圖片留在本機，但辨識文字會送至 Google 翻譯端點；品質與服務可用性可能不同。")},
    backend:{
      developer:entry("Google AI Studio · API 金鑰","建立一把 Gemini API 金鑰，貼到本機設定頁即可連線。"),
      vertex:entry("Vertex AI · Google Cloud 專案","使用 Google Cloud 專案、帳單與本機登入連線。","適合使用 Google Cloud 帳單或已有雲端專案的人。使用 Google Cloud CLI 的本機登入，不需要把服務帳戶私鑰貼進插件。")},
    memory:{
      "6000":entry("精簡 · 6,000","提供較少前文，偏向控制用量與等待。"),
      "12000":entry("標準 · 12,000（預設）","日常閱讀的起點，兼顧前文量與用量。"),
      "24000":entry("擴充 · 24,000","允許提供更多前文，可能增加費用與等待。"),
      "48000":entry("大量 · 48,000","適合想保留較多上下文時使用，可能有較高用量。")},
    cache:{
      off:entry("關閉作品資料快取（預設）","一般方式翻譯，不另外建立這項雲端快取。"),
      explicit:entry("開啟 · 重用作品資料","將固定作品資料暫存於 Google，重用時可減少重複輸入費用。","需達到所選模型的最低文字量，並可能產生儲存費。每次重用延至當下起 10 分鐘；圖片與動態記憶不放進此快取。快取無法使用時會回到一般翻譯。")},
    tier:{
      standard:entry("Standard · 一般處理（預設）","一般服務等級，適合先使用。"),
      priority:entry("Priority · 優先處理","需帳戶及模型支援，費用可能較高，仍可能遇到限流。")},
    method:{
      web:entry("公開網路搜尋＋Gemini 整理","先查公開網站，再由 Gemini 整理作品資料，不需模型內建搜尋權限。"),
      gemini:entry("Gemini 內建 Google 搜尋","由選定模型使用 Google 搜尋，是否可用依連線與模型而定。")}
  };
  const topics={
    memory:entry("參考前文的上限","數字代表估算 token，是 AI 計算文字量的單位。","上限越大，可能提供越多前文並增加費用；不會刪除本機記憶。未使用顯式快取時，限制固定資料與動態記憶合計；快取成功時，此上限限制動態記憶，固定資料另有 48,000 估算 token 額度。本頁原文、圖片與指令另計。"),
    chapterMemory:entry("整話記憶體額度","設定整話原圖暫存可使用的記憶體。","預設 1 GiB，可選 512 MiB、2 GiB 或 4 GiB。較大額度適合頁數多或高解析度的章節。這是每個整話任務的原圖暫存額度，不含偵測、OCR、補圖模型與處理中的圖片。提高額度會使用更多電腦記憶體，不改變圖片品質或 Gemini token 上限；重新開始整話翻譯後生效。"),
    chapter:entry("整話共同理解","先看完本話的原文與畫面，再共用同一份上下文翻譯。","可改善跨頁指代、譯名與語氣一致性；不會修正漏字或辨識錯誤。逐頁保留原文、譯文及資料，未讀頁另存。整話內容額外於閱讀記憶預算之外，token 用量與首次等待時間較多。BookWalker 沒有可靠的單話邊界，目前維持逐頁閱讀。"),
    prefetch:entry("預先翻譯後續畫面","在你閱讀本頁時，提前準備後面的譯圖。","雙頁閱讀時，一個畫面通常包含兩頁。範圍越大，會提前使用越多翻譯額度；開始一次後，插件會隨閱讀位置補足所選範圍。修改設定後請重新開始自動翻譯。"),
    parallel:entry("同時翻譯的數量","同時處理多個畫面可減少等待；選 1 個可依序使用前頁最新譯文。","目前畫面先完成，後續畫面才開始並行翻譯；本機找字、辨識、消字及排版仍依序處理。並行時，後頁可能還沒取得前頁最新譯文。常遇限流時可減少數量。"),
    model:entry("Gemini 翻譯模型","選擇 Google 用來理解畫面與翻譯對白的模型。","Flash-Lite 偏向輕量使用；Flash 可作一般閱讀的比較選項；Pro／Argon 可用來比較較複雜的情境。這是選用方向，實際品質、速度、價格與可用性依模型及帳戶而異。"),
    work:entry("作品記憶","讓人名、稱呼與前後對話更一致。","固定資料保存人物及世界設定；動態記憶保存已讀頁面的上下文。BookWalker、pixivコミック、一迅プラス 與カドコミ 各自分類，在閱讀頁建立作品時可自動帶入平台與書名。"),
    segment:entry("閱讀段落","把不同卷、跳讀或閱讀順序分開管理。","同一作品仍沿用固定人物與設定，但不同段落的逐頁上下文分開保存。新段落適合明顯跳讀或切換卷數；雜誌內不同作品應選擇不同作品。"),
    release:entry("釋放顯示卡資源","停止所有分頁的翻譯與預翻，卸載 GPU 模型。","關閉 Chrome 不一定會停止本機服務。暫時不閱讀時可使用此按鈕釋放顯示卡記憶體；下次翻譯會重新載入模型，第一次可能較久。"),
    research:entry("作品建檔模型","選擇用來搜尋或整理固定作品資料的 Gemini 模型。","公開網路搜尋模式中，此選項用於規劃搜尋，資料整理沿用目前翻譯模型；內建搜尋模式使用選定模型搜尋與整理。費用與可用性依連線及模型。")
  };
  function describe(group,value){
    if(group==="prefetch")return entry(value==="0"?"關閉 · 手動翻譯":`後面 ${value} 個畫面`,value==="0"?"每次翻頁後自行按翻譯。":`自動維持後面 ${value} 個畫面的譯圖。`,topics.prefetch.detail);
    if(group==="parallel")return entry(value==="1"?"1 個 · 依閱讀順序":`${value} 個 · 同時翻譯${value==="2"?"（預設）":""}`,value==="1"?"前頁完成後才翻下一頁，前文較完整。":"減少後頁等待，但可能尚無前頁最新譯文。",topics.parallel.detail);
    if(group==="model")return topics.model;
    return options[group]?.[value]||entry("選項說明","可用性依目前環境與帳戶。請選擇已準備好的選項。");
  }
  function help(key){const split=key.indexOf(":");return split<0?topics[key]:describe(key.slice(0,split),key.slice(split+1));}
  function buttonHelp(button){const select=button.dataset.helpFor?document.getElementById(button.dataset.helpFor):null;return select?describe(select.dataset.options,select.value):help(button.dataset.help);}
  const bound=new WeakSet();let tooltip=null,active=null;
  function hide(){if(tooltip)tooltip.hidden=true;if(active){active.removeAttribute("aria-describedby");active=null;}}
  function show(button){
    const item=buttonHelp(button);if(!item)return;
    if(!tooltip){tooltip=document.createElement("div");tooltip.id="comic-ui-tooltip";tooltip.className="ui-tooltip";tooltip.role="tooltip";document.body.append(tooltip);}
    hide();active=button;button.setAttribute("aria-describedby",tooltip.id);tooltip.textContent=item.detail;tooltip.hidden=false;
    const rect=button.getBoundingClientRect(),width=document.documentElement.clientWidth,height=innerHeight;
    tooltip.style.maxWidth=Math.max(180,Math.min(330,width-24))+"px";
    const box=tooltip.getBoundingClientRect();tooltip.style.left=Math.max(12,Math.min(rect.right-box.width,width-box.width-12))+"px";
    tooltip.style.top=Math.max(8,Math.min(rect.bottom+box.height+12<height?rect.bottom+8:rect.top-box.height-8,height-box.height-8))+"px";
  }
  function button(key){const b=document.createElement("button");b.type="button";b.className="ui-info";b.dataset.help=key;b.textContent="?";return b;}
  function install(root=document){
    for(const guide of root.querySelectorAll("[data-option-guide]")){
      if(guide.dataset.rendered)continue;guide.dataset.rendered="true";
      const group=guide.dataset.optionGuide;
      for(const [value,item] of Object.entries(options[group]||{})){
        const row=document.createElement("div"),heading=document.createElement("dt"),description=document.createElement("dd"),name=document.createElement("span");
        row.className="guide-option";name.textContent=item.label;description.textContent=item.summary;heading.append(name,button(group+":"+value));row.append(heading,description);guide.append(row);
      }
    }
    for(const select of root.querySelectorAll("select[data-options]")){
      if(bound.has(select))continue;bound.add(select);
      const summary=document.createElement("p");summary.className="option-summary";summary.id=select.id+"-explanation";
      const anchor=select.parentElement?.tagName==="LABEL"?select.parentElement:select;
      anchor.insertAdjacentElement("afterend",summary);select.setAttribute("aria-describedby",summary.id);
      const refresh=()=>{
        const group=select.dataset.options;
        for(const option of select.options){const item=describe(group,option.value),label=item.label+(option.disabled?" · 未就緒":"");if(group!=="model"&&item.label!=="選項說明"&&option.textContent!==label)option.textContent=label;if(!option.disabled)option.title=item.detail;}
        const item=describe(group,select.value);summary.textContent=item.summary;
        for(const control of document.querySelectorAll("[data-help-for]"))if(control.dataset.helpFor===select.id)control.setAttribute("aria-label","說明："+item.label);
      };
      select.addEventListener("change",refresh);new MutationObserver(refresh).observe(select,{childList:true,subtree:true});select._refreshHelp=refresh;refresh();
    }
    for(const target of root.querySelectorAll("[data-help],[data-help-for]")){
      if(bound.has(target))continue;bound.add(target);
      const item=buttonHelp(target);if(!item)continue;
      target.setAttribute("aria-label","說明："+item.label);target.type="button";
      target.addEventListener("mouseenter",()=>show(target));target.addEventListener("focus",()=>show(target));
      target.addEventListener("mouseleave",()=>{if(document.activeElement!==target)hide();});target.addEventListener("blur",hide);
      target.addEventListener("click",event=>{event.preventDefault();show(target);});
    }
  }
  function refresh(root=document){install(root);for(const select of root.querySelectorAll("select[data-options]"))select._refreshHelp?.();}
  if(typeof document!=="undefined"){
    document.addEventListener("keydown",event=>{if(event.key==="Escape")hide();});
    document.addEventListener("click",event=>{if(active&&!active.contains(event.target))hide();});
    window.addEventListener("scroll",()=>{if(active&&document.activeElement===active)show(active);else hide();},true);window.addEventListener("resize",hide);
    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>install(),{once:true});else queueMicrotask(()=>install());
  }
  return {options,topics,describe,install,refresh};
})();
