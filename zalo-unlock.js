/* Mở đáp án + lời giải bằng mã Zalo (thay cho đăng nhập VIP). */
(()=>{
 const KEY="lhm-zalo-unlock-v1";
 const HASH="9201789ec050e1a0a1368677ce34bbae75e2beb6dc83bce6184505a3a7cca6e6"; // sha256("zalo0946111107")
 const $=id=>document.getElementById(id);
 const unlocked=()=>{try{return localStorage.getItem(KEY)===HASH}catch{return false}};
 async function check(text){
  const norm=String(text||"").replace(/\s+/g,"").toLowerCase();
  const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(norm));
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,"0")).join("")===HASH;
 }
 function refresh(){
  try{if(typeof syncVipUI==="function")syncVipUI()}catch{}
  try{if(typeof submitted!=="undefined"&&submitted&&typeof summary==="function")summary();else{$("feedback")?.replaceChildren();if(typeof updateReviewButtons==="function")updateReviewButtons()}}catch{}
 }

 if(typeof hasValidVip==="function"){const o=hasValidVip;hasValidVip=function(){return unlocked()||o()}}
 if(typeof verifyVip==="function"){const o=verifyVip;verifyVip=async function(){return unlocked()||o()}}
 if(typeof syncVipUI==="function"){const o=syncVipUI;syncVipUI=function(){try{o()}catch{}for(const id of ["vipHome","vipSlide"]){const b=$(id);if(!b)continue;if(unlocked()){b.textContent="✓ Đã mở đáp án";b.hidden=false}else if(typeof vipName==="undefined"||!vipName)b.textContent="🔑 Nhập mã xem đáp án"}}}

 const dlg=document.createElement("dialog");dlg.id="zaloUnlockDialog";
 dlg.innerHTML='<form method="dialog" style="display:grid;gap:10px;min-width:min(86vw,340px)">'
  +'<b style="font-size:17px">Xem đáp án và lời giải</b>'
  +'<label>Nhập mã<input id="zaloCode" autocomplete="off" placeholder="Mã do thầy gửi qua Zalo" style="display:block;width:100%;margin-top:4px;padding:10px;font-size:16px;box-sizing:border-box"></label>'
  +'<p id="zaloMsg" class="muted" style="margin:0;min-height:1.2em"></p>'
  +'<div style="display:flex;gap:8px;justify-content:flex-end"><button value="cancel" formnovalidate class="btn">Đóng</button><button id="zaloOk" value="ok" class="btn primary">Mở</button></div></form>';
 const ready=()=>{document.body.append(dlg);bind()};
 if(document.body)ready();else document.addEventListener("DOMContentLoaded",ready);

 dlg.addEventListener("submit",async e=>{
  if(e.submitter?.value!=="ok")return;
  e.preventDefault();
  const msg=dlg.querySelector("#zaloMsg");
  if(await check(dlg.querySelector("#zaloCode").value)){
   try{localStorage.setItem(KEY,HASH)}catch{}
   dlg.close();refresh();
  }else msg.textContent="Mã chưa đúng.";
 });

 function openUnlock(){
  if(unlocked()){
   if(confirm("Máy này đã mở đáp án. Bấm OK để khóa lại."))try{localStorage.removeItem(KEY)}catch{};
   refresh();return;
  }
  dlg.querySelector("#zaloCode").value="";dlg.querySelector("#zaloMsg").textContent="";
  dlg.showModal();dlg.querySelector("#zaloCode").focus();
 }
 function bind(){
  if(typeof openVip==="function")openVip=openUnlock;
  for(const id of ["vipHome","vipSlide"]){const b=$(id);if(b)b.onclick=openUnlock}
  refresh();
 }
})();
