"use strict";
const $=id=>document.getElementById(id), C=BankCore;
let manifest,active=null,rows=[],filtered=[],picked=new Set(),queue=[],pos=0,answers={},shown=false,student=false,loadSeq=0;
const cache=new Map(),files=new Map();
function el(tag,txt,parent){let n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(parent)parent.append(n);return n}
function error(s){$("error").textContent=s||""}
function typeset(nodes){if(window.MathJax?.typesetPromise)window.MathJax.typesetPromise(nodes).catch(()=>{});else if(window.MathJax?.startup?.promise)window.MathJax.startup.promise.then(()=>window.MathJax.typesetPromise(nodes)).catch(()=>{})}
function sourceURL(f){return "https://github.com/pythonminh/luyen-de-vat-ly/blob/"+manifest.sourceCommit+"/"+f.path.split("/").map(encodeURIComponent).join("/")}
function readImage(f,name){if(!f)return null;let p=name.trim().replace(/\\/g,"/");let base=f.path.split("/");base.pop();let resolve=(parts)=>{let a=[];for(let v of parts){if(v==="..")a.pop();else if(v&&v!==".")a.push(v)}return a.join("/")};let candidates=[p,resolve([...base,...p.split("/")])];for(let n of [...candidates])if(!/\.[a-z]+$/i.test(n))candidates.push(n+".png",n+".jpg",n+".jpeg");for(let x of candidates)if(manifest.images[x])return manifest.images[x];return null}
function render(s,root,f,depth=0){
  if(depth>12){el("pre",s,root);return}
  s=String(s||"");let i=0;const add=t=>{if(t)el("span",t,root).className="textext"};
  while(i<s.length){
    if(s[i]==="$"){let delim=s[i+1]==="$"?"$$":"$",end=s.indexOf(delim,i+delim.length);if(end>=0){el("span",s.slice(i,end+delim.length),root).className="texmath";i=end+delim.length;continue}}
    if(s.startsWith("\\(",i)||s.startsWith("\\[",i)){let close=s[i+1]==="("?"\\)":"\\]",end=s.indexOf(close,i+2);if(end>=0){el("span",s.slice(i,end+2),root).className="texmath";i=end+2;continue}}
    if(s[i]!=="\\"){let j=i+1;while(j<s.length&&s[j]!=="\\"&&s[j]!=="$")j++;add(s.slice(i,j));i=j;continue}
    let m=/^\\([A-Za-z]+|.)/.exec(s.slice(i));if(!m){add(s[i++]);continue}
    let cmd=m[1],end=i+m[0].length,opt=C.group(s,end,"[","]");if(opt)end=opt.end;
    let arg=C.group(s,end);
    if(cmd==="begin"&&arg){
      let env=arg.value,stop="\\end{"+env+"}",j=s.indexOf(stop,arg.end);
      if(j>=0){
        let inner=s.slice(arg.end,j);
        if(["tikzpicture","axis","pspicture","picture"].includes(env)){let d=el("details",undefined,root);el("summary","Hình "+env+" — chưa biên dịch SVG",d).className="warning";el("pre",s.slice(i,j+stop.length),d).className="texraw"}
        else if(["tabular","tabularx","array"].includes(env)){let spec=C.group(inner,0);if(spec){let table=el("table",undefined,root);table.className="texTable";let text=inner.slice(spec.end).replace(/\\hline\b/g,"");for(let line of text.split(/\\\\(?:\[[^\]]*\])?/)){if(!line.trim())continue;let tr=el("tr",undefined,table);for(let cell of line.split("&"))render(cell,el("td",undefined,tr),f,depth+1)}}else el("pre",inner,root).className="texraw"}
        else if(["center","flushleft","flushright","itemchoice","itemize","enumerate","multicols"].includes(env)){let b=el("div",undefined,root);render(inner,b,f,depth+1)}
        else if(["align","align*","equation","equation*","gather","gather*"].includes(env))el("span","\\["+ (env.startsWith("align")?"\\begin{aligned}"+inner+"\\end{aligned}":inner)+"\\]",root).className="texmath";
        else{let d=el("details",undefined,root);el("summary","Khối LaTeX: "+env,d);el("pre",s.slice(i,j+stop.length),d).className="texraw"}
        i=j+stop.length;continue;
      }
    }
    if(cmd==="immini"&&arg){let b=C.group(s,arg.end);if(b){let grid=el("div",undefined,root);grid.className="immini";render(arg.value,el("div",undefined,grid),f,depth+1);render(b.value,el("div",undefined,grid),f,depth+1);i=b.end;continue}}
    if(cmd==="includegraphics"&&arg){let url=readImage(f,arg.value);if(url){let im=el("img",undefined,root);im.className="diagram";im.src=url;im.alt="Hình từ ngân hàng đề";im.onerror=()=>im.replaceWith(el("span","Không tải được hình: "+arg.value))}else el("div","Thiếu hình nguồn: "+arg.value,root).className="warning";i=arg.end;continue}
    if(cmd==="resizebox"&&arg){let b=C.group(s,arg.end),c=b&&C.group(s,b.end);if(c){render(c.value,root,f,depth+1);i=c.end;continue}}
    if(["textbf","textit","emph","underline","text","mathrm","boxed"].includes(cmd)&&arg){let b=el(cmd==="textbf"?"strong":cmd==="textit"||cmd==="emph"?"em":"span",undefined,root);render(arg.value,b,f,depth+1);i=arg.end;continue}
    if(cmd==="item"||cmd==="\\"||cmd==="par"){el("br",undefined,root);if(cmd==="item")add("• ");i=end;continue}
    if(["noindent","centering","displaystyle","small","footnotesize","quad","qquad","!"," ",",",";"].includes(cmd)){add(" ");i=end;continue}
    if(["%","&","_","#","{","}","$"].includes(cmd)){add(cmd);i=end;continue}
    add(m[0]);i=end;
  }
}
function key(q){return (q.fileId||"pilot")+":"+q.id+(q.variant!==undefined?":"+q.variant:"")}
function treeRender(){
 let term=$("treeSearch").value.trim().toLocaleLowerCase("vi"),host=$("tree");host.replaceChildren();let map=new Map();
 for(const f of manifest.files){if(term&&!f.path.toLocaleLowerCase("vi").includes(term))continue;let node=map;for(const part of [f.subject,f.grade,f.chapter,f.lesson]){if(!node.has(part))node.set(part,new Map());node=node.get(part)}node.set(f.id,f)}
 function draw(node,parent,depth){for(const [name,value] of node){if(value instanceof Map){let d=el("details",undefined,parent);d.open=!!term;el("summary",name,d);draw(value,d,depth+1)}else{let b=el("button",value.name+(value.name==="lt.tex"?" · Lý thuyết":value.name==="pp.tex"?" · Phương pháp":""),parent);b.title=value.path;b.dataset.file=value.id;b.onclick=()=>openFile(value)}}}
 draw(map,host,0);if(!host.children.length)el("p","Không có tệp phù hợp.",host);
}
async function getFile(f){
 if(cache.has(f.id))return cache.get(f.id);
 let r=await fetch("bank-src/"+f.sha+".tex");if(!r.ok)throw Error("Không tải được "+f.name);
 let raw=await r.text(),parsed=C.parse(raw).map(q=>({...q,fileId:f.id}));let v={raw,rows:parsed};cache.set(f.id,v);return v;
}
function bankMode(){student=false;document.body.classList.remove("student","presenting");$("catalogView").hidden=false;$("presentView").hidden=true;$("shareBox").hidden=true;error("")}
function setRows(newRows){rows=newRows;picked=new Set();$("filters").hidden=!rows.length;let d=$("dang");d.replaceChildren(new Option("Mọi dạng bài",""));for(const x of [...new Set(rows.map(q=>q.dang))])d.add(new Option(x,x));$("questionSearch").value="";$("kind").value="";$("level").value="";$("validOnly").checked=false;filter()}
async function openFile(f){
 let seq=++loadSeq;bankMode();active=f;for(let b of $("tree").querySelectorAll("button"))b.classList.toggle("active",b.dataset.file===f.id);
 $("breadcrumb").textContent=[f.subject,f.grade,f.chapter,f.lesson].join(" › ");$("lessonTitle").textContent=f.name;$("loadStatus").textContent="Đang đọc LaTeX…";$("fileActions").hidden=false;$("sourceLink").href=sourceURL(f);$("documentSource").hidden=true;setRows([]);
 try{let data=await getFile(f);if(seq!==loadSeq)return;setRows(data.rows);$("loadStatus").textContent=data.rows.length+" câu · "+data.rows.filter(q=>q.gradable).length+" câu có cấu trúc đáp án hợp lệ (chưa duyệt nội dung).";if(!rows.length){$("documentSource").hidden=false;$("documentSource").textContent=data.raw||"Tệp trống.";}}
 catch(e){if(seq===loadSeq){$("loadStatus").textContent=e.message;error(e.message)}}
}
$("loadLesson").onclick=async()=>{if(!active)return;let seq=++loadSeq;let same=manifest.files.filter(f=>f.subject===active.subject&&f.grade===active.grade&&f.chapter===active.chapter&&f.lesson===active.lesson&&!/^(lt|pp)\.tex$/i.test(f.name));$("loadStatus").textContent="Đang đọc "+same.length+" tệp…";let data=await Promise.allSettled(same.map(getFile));if(seq!==loadSeq)return;let list=data.filter(x=>x.status==="fulfilled").flatMap(x=>x.value.rows);let seen=new Set();list=list.filter(q=>{let k=q.text+"|"+JSON.stringify(q.options)+"|"+q.answer;if(seen.has(k))return false;seen.add(k);return true});setRows(list);$("documentSource").hidden=true;$("lessonTitle").textContent=active.lesson;$("loadStatus").textContent=list.length+" câu sau khi loại trùng nội dung chính xác · "+data.filter(x=>x.status==="rejected").length+" tệp không đọc được."};
function filter(){
 let term=$("questionSearch").value.toLocaleLowerCase("vi").trim();filtered=rows.filter(q=>(!term||[q.text,q.sourceId,q.dang].join(" ").toLocaleLowerCase("vi").includes(term))&&(!$("kind").value||q.kind===$("kind").value)&&(!$("level").value||q.level===$("level").value)&&(!$("dang").value||q.dang===$("dang").value)&&(!$("validOnly").checked||q.gradable));
 let box=$("questionList");box.replaceChildren();if(!rows.length)return;el("p",filtered.length+" / "+rows.length+" câu phù hợp",box).className="muted";
 let shown=0;const addMore=()=>{let batch=filtered.slice(shown,shown+50);for(const q of batch){let card=el("div",undefined,box);card.className="qcard";let label=el("label",undefined,card),ck=el("input",undefined,label);ck.type="checkbox";ck.checked=picked.has(key(q));ck.onchange=()=>ck.checked?picked.add(key(q)):picked.delete(key(q));label.append(" "+(q.sourceId||"Câu "+q.id)+" · "+q.kind+" · "+(q.level||"Chưa gán mức"));el("div",q.dang,card).className="meta";let prev=el("div",undefined,card);prev.className="preview";render(q.text,prev,files.get(q.fileId));if(!q.gradable||q.issues?.length)el("div",(q.issues||[]).join(" · ")||"Tự luận / chưa chấm tự động",card).className="warning";let buttons=el("div",undefined,card);buttons.className="actions";el("button","Chiếu ngay",buttons).onclick=()=>begin([q]);el("button","Xem lời giải",buttons).onclick=()=>{begin([q]);reveal(true)};el("button","Gửi link",buttons).onclick=()=>{begin([q]);share()}}shown+=batch.length;if(shown<filtered.length){let more=el("button","Xem thêm "+Math.min(50,filtered.length-shown)+" câu",box);more.onclick=()=>{more.remove();addMore()}}typeset([box])};addMore();
}
for(const id of ["questionSearch","kind","level","dang","validOnly"])$(id).addEventListener(id==="questionSearch"?"input":"change",filter);
function begin(qs){if(!qs.length){error("Chưa có câu để chiếu.");return}queue=qs.slice();pos=0;answers={};$("catalogView").hidden=true;$("presentView").hidden=false;document.body.classList.add("presenting");error("");show();window.scrollTo(0,0)}
$("practice").onclick=()=>begin(filtered);$("selected").onclick=()=>begin(rows.filter(q=>picked.has(key(q))));
const kinds=["TN","DS","TLN"],levels=["NB","TH","VD","VDC"];
for(const level of levels)for(const kind of kinds){let label=el("label",kind+" "+level,$("matrix"));label.className="matrixcell";let n=el("input",undefined,label);n.type="number";n.min=0;n.value=0;n.id="m"+kind+level}
$("matrixToggle").onclick=()=>$("matrixPanel").hidden=!$("matrixPanel").hidden;
$("matrixStart").onclick=()=>{let out=[];for(const l of levels)for(const k of kinds){let n=Number($("m"+k+l).value),pool=filtered.filter(q=>q.gradable&&q.kind===k&&q.level===l);if(!Number.isInteger(n)||n<0||n>pool.length){error(k+" "+l+": chỉ có "+pool.length+" câu hợp lệ, yêu cầu "+n);return}for(let i=pool.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}out.push(...pool.slice(0,n))}begin(out)};
function show(){
 let q=queue[pos];if(!q)return;shown=false;$("feedback").replaceChildren();$("shareBox").hidden=true;$("rawView").hidden=true;$("progress").textContent="Câu "+(pos+1)+"/"+queue.length+" · "+q.kind+(q.level?" · "+q.level:"");let box=$("question");box.replaceChildren();let f=files.get(q.fileId),a=answers[key(q)];if(q.variant!==undefined)el("p","Bài đổi số "+q.variant,box).className="meta";if(!student&&q.sourceId)el("p",q.sourceId+" · "+q.dang,box).className="meta";render(q.text,el("div",undefined,box),f);
 if(q.kind==="TN")q.options.forEach((o,i)=>{let l=el("label",undefined,box);l.className="option";l.dataset.index=i;let inp=el("input",undefined,l);inp.type="radio";inp.name="answer";inp.checked=a===i;inp.onchange=()=>{answers[key(q)]=i};let t=el("span",undefined,l);t.append("ABCD"[i]+". ");render(o.text,t,f)});
 else if(q.kind==="DS")q.options.forEach((o,i)=>{let d=el("div",undefined,box);d.append("abcd"[i]+") ");render(o.text,d,f);let r=el("div",undefined,box);r.className="tf";for(let v of [true,false]){let l=el("label",undefined,r),inp=el("input",undefined,l);inp.type="radio";inp.name="tf"+i;inp.checked=a?.[i]===v;inp.onchange=()=>{(answers[key(q)]??={})[i]=v};l.append(v?"Đúng":"Sai")}});
 else{let inp=el("input",undefined,box);inp.placeholder=q.kind==="TLN"?"Nhập đáp án":"Nhập kết quả để tự đối chiếu";inp.value=a||"";inp.oninput=()=>answers[key(q)]=inp.value}
 if(!q.gradable)el("p","Câu nguồn chưa đủ cấu trúc chấm điểm; cần giáo viên kiểm tra.",box).className="warning";
 if(!student&&q.issues?.length)el("p",q.issues.join(" · "),box).className="warning";
 $("check").disabled=!q.gradable;$("prev").disabled=pos===0;$("next").disabled=pos===queue.length-1;$("variant").disabled=!C.variant(q,0);$("raw").disabled=!q.raw;$("share").disabled=false;typeset([box])
}
function reveal(withSolution){let q=queue[pos];if(!q)return;let f=$("feedback");f.replaceChildren();if(q.gradable){el("strong","Đáp án nguồn: "+C.answer(q),f);if(q.kind==="TN")for(let node of $("question").querySelectorAll(".option"))node.classList.toggle("correct",q.options[Number(node.dataset.index)]?.correct===true)}else el("strong","Chưa có đáp án chấm tự động",f);if(withSolution){let d=el("div",undefined,f);render(q.solution||"Chưa có lời giải trong nguồn.",d,files.get(q.fileId))}shown=true;typeset([f])}
$("check").onclick=()=>{let q=queue[pos];if(!q)return;let a=answers[key(q)];if(a===undefined||a===""||(q.kind==="DS"&&Object.keys(a).length!==4)){$("feedback").textContent="Hãy trả lời đầy đủ trước khi kiểm tra.";return}let s=C.score(q,a);$("feedback").textContent=s===null?"Tự đối chiếu":s===1?"Chính xác!":s===0?"Chưa đúng.":"Đúng một phần: "+s;$("feedback").className=s===1?"good":"bad"};
$("reveal").onclick=()=>reveal(false);$("solution").onclick=()=>reveal(true);$("prev").onclick=()=>{if(pos>0){pos--;show()}};$("next").onclick=()=>{if(pos+1<queue.length){pos++;show()}};
$("raw").onclick=()=>{let q=queue[pos];if(!q)return;$("rawView").textContent=q.raw||"";$("rawView").hidden=!$("rawView").hidden};
$("variant").onclick=()=>{if(!queue[pos])return;let q=C.variant(queue[pos],Math.floor(Math.random()*100000));if(!q)return;queue[pos]=q;show()};
$("full").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{error("Dùng F11 để toàn màn hình.")}};
$("back").onclick=bankMode;$("home").onclick=()=>{if(student)location.href=location.pathname;else bankMode()};
document.addEventListener("keydown",e=>{if(student||$("presentView").hidden||["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName))return;if(e.key==="ArrowRight")$("next").click();if(e.key==="ArrowLeft")$("prev").click();if(e.key==="Escape"&&!document.fullscreenElement)bankMode()});
function link(q){let u=new URL(location.href);u.search="";u.hash="";if(q.fileId){u.searchParams.set("file",q.fileId);u.searchParams.set("q",q.id)}else{u.searchParams.set("lesson","boyle-khoi12");u.searchParams.set("q",q.id)}if(q.variant!==undefined)u.searchParams.set("v",q.variant);return u.href}
function share(){let q=queue[pos];if(!q)return;let url=link(q);$("shareBox").hidden=false;$("shareUrl").value=url;$("openStudent").href=url;$("shareStatus").textContent="Học sinh mở đúng câu và số liệu đang chiếu.";let target=$("qr");target.replaceChildren();try{if(window.QRCode)new window.QRCode(target,{text:url,width:180,height:180});else el("p","Không tải được bộ tạo QR. Vẫn có thể sao chép link.",target)}catch{el("p","Không tạo được QR; sử dụng link.",target)}}
$("share").onclick=share;$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("shareUrl").value);$("shareStatus").textContent="Đã sao chép link."}catch{$("shareUrl").focus();$("shareUrl").select();$("shareStatus").textContent="Nhấn Ctrl+C hoặc giữ để sao chép."}};
async function shared(p){let file=p.get("file"),id=p.get("q"),lesson=p.get("lesson");if(!file&&!lesson&&!id)return false;student=true;document.body.classList.add("student");$("catalogView").hidden=true;$("presentView").hidden=false;let q;
 if(file){let f=files.get(file);if(!f)throw Error("Tệp trong link không còn ở phiên bản ngân hàng này.");q=(await getFile(f)).rows.find(x=>x.id===id)}
 else if(lesson==="boyle-khoi12"){let r=await fetch("lessons/boyle-khoi12.json");if(!r.ok)throw Error("Không tải được bài cũ.");q=(await r.json()).find(x=>x.id===id)}
 if(!q)throw Error("Không tìm thấy câu hỏi.");if(p.has("v")){q=C.variant(q,p.get("v"));if(!q)throw Error("Mã đổi số không hợp lệ.")}
 queue=[q];pos=0;answers={};show();return true;
}
$("treeSearch").oninput=treeRender;
(async()=>{try{let r=await fetch("bank-manifest.json");if(!r.ok)throw Error("Không tải được danh mục ngân hàng.");manifest=await r.json();for(const f of [...(manifest.archive||[]),...manifest.files])files.set(f.id,f);$("bankCount").textContent=manifest.files.length+" tệp LaTeX · "+Object.keys(manifest.images).length+" ảnh nguồn";treeRender();$("loadStatus").textContent="Chọn tệp đề để xem các câu. Có thể tìm tên bài ở ô bên trái.";if(await shared(new URLSearchParams(location.search)))return;}catch(e){error(e.message);$("loadStatus").textContent=e.message}})();