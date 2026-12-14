/* V98: local encrypted Gemini JSON, unlocked with current ADMIN secret. */
(()=>{
"use strict";
const STORAGE="lhm.gemini.vault.v1", enc=new TextEncoder(),dec=new TextDecoder();
const b64=b=>btoa(String.fromCharCode(...b)),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const validModel=s=>typeof s==="string"&&/^gemini-[a-z0-9.-]{1,100}$/i.test(s);
function validate(data){
 if(!data||!Array.isArray(data.keys)||data.keys.length>100)throw Error("Danh sách key không hợp lệ (tối đa 100).");
 const keys=[...new Set(data.keys.map(k=>typeof k==="string"?k.trim():""))];
 if(keys.some(k=>!/^[A-Za-z0-9_-]{15,512}$/.test(k)))throw Error("Có API key không hợp lệ.");
 const selected=keys.includes(data.selected)?data.selected:keys[0]||"";
 return {keys,selected,model:validModel(data.model)?data.model:""};
}
async function derive(secret,salt){
 const material=await crypto.subtle.importKey("raw",enc.encode(secret),"PBKDF2",false,["deriveKey"]);
 return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:250000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function seal(data,secret){
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await derive(secret,salt),ct=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc.encode(JSON.stringify(validate(data))));
 return JSON.stringify({format:"LHM-Gemini-Encrypted",version:1,salt:b64(salt),iv:b64(iv),data:b64(new Uint8Array(ct))});
}
async function unseal(raw,secret){
 if(typeof raw!=="string"||raw.length>200000)throw Error("Tệp JSON quá lớn.");
 const j=JSON.parse(raw);
 if(j.format!=="LHM-Gemini-Encrypted"||j.version!==1||typeof j.salt!=="string"||typeof j.iv!=="string"||typeof j.data!=="string")throw Error("Không đúng JSON mã hóa LHM.");
 const salt=bytes(j.salt),iv=bytes(j.iv),ct=bytes(j.data);
 if(salt.length!==16||iv.length!==12||ct.length>100000)throw Error("JSON mã hóa không hợp lệ.");
 try{const key=await derive(secret,salt);return validate(JSON.parse(dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv},key,ct))))}catch{throw Error("Không mở được kho JSON: mật khẩu ADMIN đã đổi hoặc tệp bị hỏng.")}
}
let queue=Promise.resolve();
window.addEventListener("message",e=>{
 if(e.origin!=="null"||!e.data||e.data.type!=="vault-request"||!canEdit()||student||isSharedRoute())return;
 const frame=[document.getElementById("lvFrame"),document.getElementById("geminiVaultFrame")].find(f=>f&&f.contentWindow===e.source&&/^gemini-(?:levels-v91|v72)\.html\?v=98-vault$/.test(f.getAttribute("src")||""));
 if(!frame)return;
 const source=e.source,m=e.data,g=adminGeneration,secret=editorAdminSecret;
 const active=()=>canEdit()&&!student&&!isSharedRoute()&&g===adminGeneration&&secret===editorAdminSecret&&frame.contentWindow===source&&/^gemini-(?:levels-v91|v72)\.html\?v=98-vault$/.test(frame.getAttribute("src")||"");
 const reply=(payload)=>{if(active())source.postMessage({type:"vault-response",id:m.id,...payload},"*")};
 queue=queue.then(async()=>{
  if(!active())return;
  try{
   if(m.action==="load"){const raw=localStorage.getItem(STORAGE);const data=raw?await unseal(raw,secret):null;reply({ok:true,data});return}
   if(m.action==="save"||m.action==="export"){
    const raw=await seal(m.data,secret);if(!active())return;
    if(m.action==="save"){localStorage.setItem(STORAGE,raw);reply({ok:true,message:"Đã lưu JSON mã hóa trên trình duyệt."})}
    else{const url=URL.createObjectURL(new Blob([raw],{type:"application/json"})),link=document.createElement("a");link.href=url;link.download="LHM-Gemini-keys-encrypted.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);reply({ok:true,message:"Đã xuất JSON mã hóa."})}
    return;
   }
   if(m.action==="import"){const data=await unseal(m.raw,secret);reply({ok:true,data,message:"Đã đọc JSON mã hóa. Bấm Lưu trên máy để ghi nhớ."});return}
   if(m.action==="delete"){localStorage.removeItem(STORAGE);reply({ok:true,message:"Đã xóa kho JSON trên trình duyệt."});return}
   throw Error("Thao tác kho không hợp lệ.");
  }catch(e){reply({ok:false,error:String(e.message||"Không truy cập được kho JSON.").slice(0,200)})}
 }).catch(()=>{});
});
})();