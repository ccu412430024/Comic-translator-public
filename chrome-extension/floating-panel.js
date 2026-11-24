/* Shared reading controls. Presentation state stays in this tab's isolated world. */
(()=>{
  "use strict";
  if(globalThis.ComicFloatingPanel)return;
  const preferences={collapsed:false,point:null},GAP=12;
  const css=`
    .floating-panel{position:fixed;box-sizing:border-box;width:340px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);display:flex;flex-direction:column;background:#173c2f;color:#f3f7ed;border:1px solid #496452;border-radius:12px;box-shadow:0 5px 24px #0004;pointer-events:auto;font:13px/1.6 'Microsoft JhengHei',system-ui,sans-serif;overflow:hidden}
    .floating-panel *{box-sizing:border-box}.floating-panel [hidden]{display:none!important}
    .floating-head{display:flex;align-items:center;gap:5px;padding:6px 7px;border-bottom:1px solid #ffffff1c;flex-shrink:0}
    .floating-panel button{appearance:none;font:12px/1.5 'Microsoft JhengHei',system-ui,sans-serif;cursor:pointer;border:0;border-radius:6px;color:#214531;background:#edf4e8;padding:6px 9px;white-space:nowrap}
    .floating-panel button:hover{background:#dbe9cf}.floating-panel button:focus-visible{outline:2px solid #b2d7a8;outline-offset:2px}
    .floating-panel .drag-handle{display:flex;align-items:center;gap:8px;flex:1;min-width:0;text-align:left;padding:5px 6px;background:transparent;color:inherit;cursor:grab;touch-action:none;user-select:none}
    .floating-panel .drag-handle:hover{background:#ffffff12}
    .floating-panel[data-dragging] .drag-handle{cursor:grabbing}.grip{width:9px;height:15px;flex-shrink:0;opacity:.65;background:radial-gradient(circle,#d7e6cf 1px,transparent 1.6px) 0 0/5px 5px}
    .floating-titles{min-width:0;display:grid;gap:0}.floating-title{font-size:13px;font-weight:600;letter-spacing:.03em}.floating-compact{display:none;font-size:11px;font-weight:400;color:#bcd1b5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .floating-panel .fold-button{background:#ffffff12;color:#e7f1df;padding:5px 7px}.floating-panel .fold-button:hover,.floating-panel .close-button:hover{background:#ffffff27}
    .floating-panel .close-button{background:transparent;color:#dce7d6;font:20px/1 system-ui;width:28px;height:28px;padding:0;flex-shrink:0}
    .floating-body{padding:11px 13px 12px;min-height:0;overflow:auto;overscroll-behavior:contain;max-height:280px}
    .floating-status{margin:0;font-size:12px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
    .floating-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:11px}.floating-actions:empty{display:none}
    .floating-panel[data-collapsed]{width:230px}.floating-panel[data-collapsed] .floating-body{display:none}.floating-panel[data-collapsed] .floating-head{border:0}.floating-panel[data-collapsed] .floating-compact{display:block}
    @media(max-height:200px){.floating-body{padding-top:6px;padding-bottom:6px}}
  `;
  function compact(text){
    const ahead=text.match(/(?:自動預翻|預翻譯)\s*\d+\/\d+/);if(ahead)return ahead[0];
    if(/失敗|錯誤|無法/.test(text))return "需要留意 · 展開查看";
    if(/等待|冷卻|稍後/.test(text))return "等待中";
    if(/已套用|處文字|已完成/.test(text))return "譯圖就緒";
    return "處理中";
  }
  function create({root,host,onClose,closeLabel="關閉譯圖"}){
    const sheet=new CSSStyleSheet();sheet.replaceSync(css);root.adoptedStyleSheets=[...root.adoptedStyleSheets,sheet];
    const panel=document.createElement('section');panel.className='floating-panel';panel.setAttribute('role','region');panel.setAttribute('aria-label','漫畫翻譯懸浮窗');
    const header=document.createElement('div');header.className='floating-head';
    const handle=document.createElement('button');handle.type='button';handle.className='drag-handle';handle.title='拖曳移動；方向鍵微調，Home 回到右上角';handle.setAttribute('aria-label','移動漫畫翻譯懸浮窗，方向鍵微調，Home 回到右上角');
    const grip=document.createElement('span');grip.className='grip';grip.setAttribute('aria-hidden','true');
    const titles=document.createElement('span');titles.className='floating-titles';const title=document.createElement('span');title.className='floating-title';title.textContent='漫畫翻譯';
    const summary=document.createElement('span');summary.className='floating-compact';summary.textContent='處理中';titles.append(title,summary);handle.append(grip,titles);
    const fold=document.createElement('button');fold.type='button';fold.className='fold-button';fold.setAttribute('aria-controls','comic-floating-body');
    const close=document.createElement('button');close.type='button';close.className='close-button';close.textContent='×';close.title=closeLabel;close.setAttribute('aria-label',closeLabel);close.onclick=event=>{event.stopPropagation();onClose();};
    header.append(handle,fold,close);
    const body=document.createElement('div');body.className='floating-body';body.id='comic-floating-body';
    const label=document.createElement('p');label.className='floating-status';label.setAttribute('role','status');label.setAttribute('aria-live','polite');
    const actions=document.createElement('div');actions.className='floating-actions';body.append(label,actions);panel.append(header,body);root.append(panel);
    const listeners=new AbortController();let drag=null,disposed=false;
    const listen=(node,type,fn,options={})=>node.addEventListener(type,fn,{...options,signal:listeners.signal});
    const limits=()=>{const r=panel.getBoundingClientRect(),gap=Math.min(GAP,Math.max(0,(innerWidth-r.width)/2),Math.max(0,(innerHeight-r.height)/2));return {x:Math.max(0,innerWidth-r.width-gap*2),y:Math.max(0,innerHeight-r.height-gap*2),gap};};
    function position(left,top,remember=false){
      const limit=limits(),x=Math.max(limit.gap,Math.min(left,limit.gap+limit.x)),y=Math.max(limit.gap,Math.min(top,limit.gap+limit.y));
      panel.style.left=x+'px';panel.style.top=y+'px';
      if(remember)preferences.point={x:limit.x?(x-limit.gap)/limit.x:0,y:limit.y?(y-limit.gap)/limit.y:0};
    }
    function layout(){
      if(disposed||drag)return;const limit=limits(),point=preferences.point;
      position(point?limit.gap+point.x*limit.x:innerWidth-panel.getBoundingClientRect().width-GAP,point?limit.gap+point.y*limit.y:GAP);
    }
    function refreshMount(){
      const parent=document.fullscreenElement||document.documentElement;if(host.parentNode!==parent)parent.append(host);layout();
    }
    function collapsed(){panel.toggleAttribute('data-collapsed',preferences.collapsed);fold.textContent=preferences.collapsed?'展開':'收合';fold.title=preferences.collapsed?'展開翻譯狀態與操作':'收合懸浮窗，翻譯會繼續';fold.setAttribute('aria-label',preferences.collapsed?'展開翻譯懸浮窗':'收合翻譯懸浮窗');fold.setAttribute('aria-expanded',String(!preferences.collapsed));body.inert=preferences.collapsed;layout();}
    listen(fold,'click',()=>{preferences.collapsed=!preferences.collapsed;collapsed();});
    listen(handle,'pointerdown',event=>{
      if(event.button!==0||!event.isPrimary)return;event.preventDefault();const r=panel.getBoundingClientRect();drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:r.x,top:r.y};panel.setAttribute('data-dragging','');handle.setPointerCapture(event.pointerId);
    });
    listen(handle,'pointermove',event=>{if(!drag||event.pointerId!==drag.id)return;event.preventDefault();position(drag.left+event.clientX-drag.x,drag.top+event.clientY-drag.y,true);});
    const end=event=>{if(!drag||event.pointerId!==drag.id)return;drag=null;panel.removeAttribute('data-dragging');if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);layout();};
    for(const type of ['pointerup','pointercancel','lostpointercapture'])listen(handle,type,end);
    listen(handle,'keydown',event=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(event.key))return;event.preventDefault();
      if(event.key==='Home'){preferences.point=null;layout();return;}
      const step=event.shiftKey?30:10,r=panel.getBoundingClientRect();position(r.x+(event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0),r.y+(event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0),true);
    });
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','click','dblclick','keydown','keyup','wheel','contextmenu'])listen(panel,type,event=>event.stopPropagation());
    listen(window,'resize',layout);listen(document,'fullscreenchange',refreshMount);
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(layout):null;observer?.observe(panel);
    collapsed();refreshMount();
    return {panel,label,actions,refreshMount,
      status(value){const text=String(value||'');label.textContent=text;summary.textContent=compact(text);summary.title=text;layout();},
      dispose(){if(disposed)return;disposed=true;listeners.abort();observer?.disconnect();panel.remove();}};
  }
  globalThis.ComicFloatingPanel={create};
})();
