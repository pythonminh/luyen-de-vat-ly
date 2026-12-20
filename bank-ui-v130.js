/* Ngân hàng: tách rõ "Bài tập theo chương" và "Đề ôn thi – kiểm tra". */
(()=>{
 const $=id=>document.getElementById(id);
 const TAB_KEY="lhm-bank-tab-v1";
 const TERMS=["GK1","HK1","GK2","HK2"];
 const TERM_NAME={GK1:"Giữa kì I",HK1:"Cuối kì I",GK2:"Giữa kì II",HK2:"Cuối kì II"};
 const EXAM="Đề kiểm tra";
 const params=new URLSearchParams(location.search);
 let tab=params.get("tab")||(()=>{try{return localStorage.getItem(TAB_KEY)}catch{return null}})()||"bai";
 if(tab!=="de")tab="bai";
 const files=()=>(typeof manifest!=="undefined"&&manifest&&manifest.files)||[];
 const chap=f=>typeof displayChapter==="function"?displayChapter(f):f.chapter;
 const lesson=f=>typeof displayLesson==="function"?displayLesson(f):f.lesson;
 const fname=f=>typeof displayFile==="function"?displayFile(f):f.name;
 const termOf=f=>(String(lesson(f)).match(/^(GK|HK)\s*([12])/i)||[]).slice(1).join("").toUpperCase();
 const coll=new Intl.Collator("vi",{numeric:true,sensitivity:"base"});
 const subjOrder=s=>s==="Vật lý"?0:s==="Toán"?1:2;
 const mk=(tag,cls,text,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(parent)parent.append(e);return e};
 const isExam=f=>chap(f)===EXAM;
 function examName(f){
  const segs=String(f.path||"").split("/"),i=segs.findIndex(x=>/^(GK|HK)\s*[12]$/i.test(x.trim()));
  let rest=(i>=0?segs.slice(i+1):[f.name]).join(" · ").replace(/\.tex$/i,"");
  rest=rest.replace(/(^|· )de\s*(\d*)$/i,(m,a,n)=>a+(n?"Đề "+n:"")).replace(/ · $/,"").trim();
  return rest||"Đề";
 }

 /* ---- Tabs trên cây thư mục ---- */
 function buildTabs(){
  const search=$("treeSearch");if(!search||$("bankTabs"))return;
  const bar=mk("div","bankTabs");bar.id="bankTabs";bar.setAttribute("role","tablist");
  for(const [k,label] of [["bai","📘 Bài tập"],["de","📝 Đề ôn thi"]]){
   const b=mk("button","bankTab",label,bar);b.type="button";b.dataset.tab=k;b.setAttribute("role","tab");
   b.onclick=()=>setTab(k,true);
  }
  search.before(bar);
 }
 function setTab(k,user){
  tab=k;try{localStorage.setItem(TAB_KEY,k)}catch{}
  document.body.dataset.bankTab=k;
  for(const b of document.querySelectorAll(".bankTab"))b.setAttribute("aria-selected",String(b.dataset.tab===k));
  applyTree();
  if(user)renderHome();
 }

 /* ---- Hậu xử lí cây do treeRender vẽ ---- */
 const label=d=>d.querySelector(":scope>summary>span")?.textContent||"";
 function applyTree(){
  const host=$("tree");if(!host)return;
  for(const d of host.querySelectorAll("details"))d.classList.remove("examNode","hasExam","noExam","tabHidden");
  const exams=[...host.querySelectorAll("details")].filter(d=>label(d)===EXAM);
  for(const d of exams){
   d.classList.add("examNode");
   const span=d.querySelector(":scope>summary>span");if(span)span.dataset.label="📝 Đề ôn thi – kiểm tra";
   const parent=d.parentElement,sum=parent.querySelector(":scope>summary");
   if(sum&&sum.nextSibling!==d)sum.after(d);
   const kids=[...d.querySelectorAll(":scope>details")];
   kids.sort((a,b)=>{const ta=TERMS.indexOf(label(a).slice(0,3).toUpperCase()),tb=TERMS.indexOf(label(b).slice(0,3).toUpperCase());return (ta<0?9:ta)-(tb<0?9:tb)});
   for(const k of kids)d.append(k);
   for(let p=d.parentElement;p&&p.id!=="tree";p=p.parentElement)if(p.tagName==="DETAILS")p.classList.add("hasExam");
  }
  for(const d of host.querySelectorAll(":scope details"))if(!d.classList.contains("examNode")&&!d.classList.contains("hasExam")&&!d.closest(".examNode"))d.classList.add("noExam");
  if(tab==="de"){
   for(const d of host.querySelectorAll("details.noExam"))if(!d.parentElement.closest("details.noExam"))d.classList.add("tabHidden");
   for(const d of host.querySelectorAll("details.hasExam,details.examNode"))if(!$("treeSearch")?.value)d.open=true;
  }else{
   for(const d of exams)d.classList.add("tabHidden");
  }
  let empty=host.querySelector(".tabEmpty");
  const visible=[...host.querySelectorAll(":scope>details")].some(d=>!d.classList.contains("tabHidden"));
  if(!visible&&!empty){empty=mk("p","tabEmpty muted",tab==="de"?"Chưa có đề ôn thi phù hợp.":"Không có bài tập phù hợp.",host)}
  if(visible&&empty)empty.remove();
 }

 /* ---- Trang tổng quan khi chưa chọn tệp ---- */
 function openPath(parts){
  setTab(parts[2]===EXAM?"de":"bai",false);
  const host=$("tree");let node=host;
  for(const part of parts){const d=[...node.querySelectorAll(":scope>details")].find(x=>label(x)===part);if(!d)break;d.open=true;node=d}
  if(node!==host){node.scrollIntoView({block:"center",behavior:"smooth"});node.classList.add("flash");setTimeout(()=>node.classList.remove("flash"),1400)}
  try{if(typeof setBankDrawer==="function")setBankDrawer(true)}catch{}
 }
 function open(f){try{openFile(f)}catch(e){console.error(e)}}
 function groups(list){
  const m=new Map();
  for(const f of list){if(f.subject==="Khác")continue;const k=f.subject+"\u001f"+f.grade;if(!m.has(k))m.set(k,{subject:f.subject,grade:f.grade,files:[]});m.get(k).files.push(f)}
  return [...m.values()].sort((a,b)=>subjOrder(a.subject)-subjOrder(b.subject)||coll.compare(a.subject,b.subject)||coll.compare(a.grade,b.grade));
 }
 function renderHome(){
  const host=$("bankHome");if(!host)return;host.replaceChildren();
  const all=files();if(!all.length)return;
  const sw=mk("div","bhSwitch",null,host);
  for(const [k,t,sub] of [["bai","📘 Bài tập theo chương","Luyện theo từng bài, từng dạng"],["de","📝 Đề ôn thi – kiểm tra","Giữa kì, cuối kì I và II"]]){
   const b=mk("button","bhSwitchBtn",null,sw);b.type="button";b.dataset.tab=k;b.setAttribute("aria-pressed",String(tab===k));
   mk("b",null,t,b);mk("span",null,sub,b);b.onclick=()=>setTab(k,true);
  }
  const grid=mk("div","bhGrid",null,host);
  if(tab==="de"){
   for(const g of groups(all.filter(isExam))){
    const card=mk("article","bhCard exam",null,grid);
    mk("h3",null,g.subject+" · "+g.grade,card);
    const chips=mk("div","bhTerms",null,card),list=mk("div","bhFiles",null,card);
    for(const t of TERMS){
     const fs=g.files.filter(f=>termOf(f)===t).sort((a,b)=>coll.compare(examName(a),examName(b)));
     const c=mk("button","bhTerm"+(fs.length?"":" empty"),null,chips);c.type="button";c.disabled=!fs.length;
     mk("b",null,t,c);mk("span",null,fs.length?fs.length+" đề":"chưa có",c);c.title=TERM_NAME[t];
     c.onclick=()=>{if(fs.length===1)return open(fs[0]);const on=c.classList.toggle("on");for(const o of chips.children)if(o!==c)o.classList.remove("on");list.replaceChildren();if(!on)return;mk("div","bhListHead",TERM_NAME[t],list);for(const f of fs){const b=mk("button","bhFile",examName(f),list);b.type="button";b.title=f.path;b.onclick=()=>open(f)}};
    }
   }
   const missing=groups(all.filter(f=>!isExam(f))).filter(g=>!all.some(f=>isExam(f)&&f.subject===g.subject&&f.grade===g.grade));
   if(missing.length)mk("p","muted bhNote","Chưa có đề ôn thi: "+missing.map(g=>g.subject+" "+g.grade).join(", ")+".",host);
  }else{
   for(const g of groups(all.filter(f=>!isExam(f)))){
    const card=mk("article","bhCard",null,grid);
    mk("h3",null,g.subject+" · "+g.grade,card);
    const ul=mk("div","bhChapters",null,card),m=new Map();
    for(const f of g.files){const c=chap(f);if(!m.has(c))m.set(c,new Set());m.get(c).add(lesson(f))}
    for(const [c,ls] of [...m].sort((a,b)=>coll.compare(a[0],b[0]))){
     const b=mk("button","bhChapter",null,ul);b.type="button";mk("span",null,c,b);mk("small",null,ls.size+" bài",b);
     b.onclick=()=>openPath([g.subject,g.grade,c]);
    }
   }
  }
 }
 function syncHomeVisibility(){
  const host=$("bankHome"),title=$("lessonTitle");if(!host||!title)return;
  const atHome=title.textContent.trim()==="Chọn học liệu";host.hidden=!atHome;document.body.classList.toggle("bankAtHome",atHome);
 }

 /* ---- Gắn vào ứng dụng ---- */
 function init(){
  buildTabs();
  const status=$("loadStatus");
  if(status&&!$("bankHome")){const h=mk("div");h.id="bankHome";status.after(h)}
  if(typeof treeRender==="function"){const o=treeRender;treeRender=function(){o.apply(this,arguments);applyTree();renderHome()}}
  if(typeof openFile==="function"){const o=openFile;openFile=function(){const r=o.apply(this,arguments);setTimeout(syncHomeVisibility,0);return r}}
  const title=$("lessonTitle");if(title)new MutationObserver(syncHomeVisibility).observe(title,{childList:true,characterData:true,subtree:true});
  setTab(tab,false);
  if(files().length){applyTree();renderHome()}
  syncHomeVisibility();
  if(params.get("unlock")==="1")setTimeout(()=>{try{openVip()}catch{}},600);
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
