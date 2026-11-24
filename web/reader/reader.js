"use strict";
const $=id=>document.getElementById(id);
let connectionSettings={},dirty=false,loaded=false,checking=false,extensionPath="";
const picker=ComicGeminiModels.create({select:$("gemini-model"),input:$("custom-model"),field:$("custom-model-field"),onChange:()=>markDirty()});
function feedback(id,text,error=false){$(id).textContent=text;$(id).classList.toggle("error",error);}
async function api(path,data){
  const response=await fetch(path,data===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const value=await response.json();if(!response.ok)throw new Error(value.error||"無法連接本機服務，請稍後重試。");return value;
}
function showBackend(){
  const vertex=$("gemini-backend").value==="vertex";
  $("vertex-settings").hidden=$("vertex-instructions").hidden=!vertex;
  $("developer-settings").hidden=$("developer-instructions").hidden=vertex;
  const project=$("vertex-project").value.trim();
  $("vertex-quota-command").textContent="gcloud auth application-default set-quota-project "+(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)?project:"YOUR_PROJECT_ID");
}
function updateButtons(){
  $("check-gemini").disabled=!loaded||dirty||checking||!picker.valid()||!ComicGeminiConnection.ready(connectionSettings);
  $("save-settings").disabled=!loaded||checking||!picker.valid();
}
function markDirty(){dirty=true;showBackend();updateButtons();$("key-state").textContent="尚未儲存的變更";$("key-state").classList.remove("ready");feedback("model-status","");feedback("settings-status","設定已修改，儲存後再測試連線。");}
function applySettings(settings,{preserveDraft=false}={}){
  connectionSettings=settings;extensionPath=settings.extension_path||extensionPath;loaded=true;
  if(!preserveDraft){
    $("gemini-backend").value=settings.gemini_backend||"developer";
    $("vertex-project").value=settings.vertex_project||"";$("vertex-location").value=settings.vertex_location||"global";
    picker.load(settings.gemini_models,settings.model);dirty=false;
  }else picker.load(settings.gemini_models,picker.value());
  const ready=ComicGeminiConnection.ready(settings);
  $("key-state").textContent=dirty?"尚未儲存的變更":ready?"目前連線方式已設定":"尚待完成連線設定";$("key-state").classList.toggle("ready",ready&&!dirty);
  $("vertex-auth-state").textContent=settings.vertex_auth?.message||"請依右側步驟完成 Google Cloud 本機登入。";
  $("connection").textContent="本機服務已連線";$("connection").className="connection connected";
  showBackend();updateButtons();ComicUiHelp.refresh();
}
$("settings-form").addEventListener("submit",async event=>{
  event.preventDefault();if(!loaded||checking)return;
  if(!picker.valid()){feedback("settings-status","請選擇模型，或輸入有效的模型 ID。",true);return;}
  const payload={gemini_backend:$("gemini-backend").value,vertex_project:$("vertex-project").value.trim(),vertex_location:$("vertex-location").value.trim(),model:picker.value()};
  if($("api-key").value.trim())payload.key=$("api-key").value.trim();
  checking=true;updateButtons();feedback("settings-status","正在儲存設定…");
  try{
    const settings=await api("/api/settings",payload);$("api-key").value="";$("api-key").type="password";$("toggle-key").textContent="顯示";$("toggle-key").setAttribute("aria-pressed","false");$("toggle-key").setAttribute("aria-label","顯示 API 金鑰");
    applySettings(settings);feedback("settings-status","連線設定已儲存。可測試連線，再回到閱讀頁重新開啟插件。");feedback("model-status","");
  }catch(error){feedback("settings-status",error.message,true);}
  finally{checking=false;updateButtons();}
});
for(const id of ["gemini-backend","vertex-project","vertex-location","api-key"])$(id).addEventListener(id==="gemini-backend"?"change":"input",markDirty);
$("toggle-key").addEventListener("click",()=>{const visible=$("api-key").type==="password";$("api-key").type=visible?"text":"password";$("toggle-key").textContent=visible?"隱藏":"顯示";$("toggle-key").setAttribute("aria-pressed",String(visible));$("toggle-key").setAttribute("aria-label",visible?"隱藏 API 金鑰":"顯示 API 金鑰");});
$("check-gemini").addEventListener("click",async()=>{
  if(!loaded||dirty||checking||!picker.valid())return;checking=true;updateButtons();feedback("model-status","正在檢查所選模型的連線…");
  try{const value=await api("/api/gemini/check",{model:picker.value()});feedback("model-status",value.message||"連線正常，可以開始閱讀。");}
  catch(error){feedback("model-status",error.message,true);}
  finally{checking=false;updateButtons();}
});
$("refresh-auth").addEventListener("click",async()=>{
  $("refresh-auth").disabled=true;
  try{applySettings(await api("/api/settings"),{preserveDraft:true});feedback("settings-status",dirty?"登入狀態已更新；請儲存目前填寫的設定。":"登入狀態已更新，可測試連線。");}
  catch(error){feedback("settings-status",error.message,true);}
  finally{$("refresh-auth").disabled=false;}
});
async function copy(text,button){
  const original=button.textContent;
  try{await navigator.clipboard.writeText(text);button.textContent="已複製";setTimeout(()=>button.textContent=original,1600);}
  catch{feedback("path-status","無法自動複製，請手動複製：\n"+text,true);}
}
$("copy-extensions").addEventListener("click",event=>copy("chrome://extensions",event.currentTarget));
$("copy-path").addEventListener("click",event=>{if(extensionPath)copy(extensionPath,event.currentTarget);else feedback("path-status","尚未取得資料夾路徑，請先確認本機服務已啟動。",true);});
for(const button of document.querySelectorAll("[data-copy-id]"))button.addEventListener("click",()=>copy($(button.dataset.copyId).textContent,button));
showBackend();updateButtons();
(async()=>{
  try{applySettings(await api("/api/settings"),{preserveDraft:dirty});}
  catch{$("connection").textContent="本機服務尚未連線";$("connection").className="connection error";feedback("settings-status","請先執行 scripts/start-reader.ps1 啟動本機服務，再重新整理此頁。",true);}
})();
