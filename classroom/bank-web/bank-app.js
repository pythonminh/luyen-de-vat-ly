"use strict";
const $=id=>document.getElementById(id), C=BankCore;
let manifest,active=null,rows=[],filtered=[],picked=new Set(),queue=[],pos=0,answers={},shown=false,student=false,loadSeq=0;let checkedState={},revealedMode="",fontScale=1,examMode=false,submitted=false,examToken="";let duration=45,startedAt=0,deadline=0,finishedAt=0,studentInfo={name:"",cls:""},examTitle="Bài luyện tập",reportData=null,clockTimer=null;
const cache=new Map(),files=new Map();
let reviewMode="exam",liveVersion="",liveAdmin=false,liveId="",liveToken="",liveBusy=false,livePending=false,liveTimer=null,liveSeq=0,liveRole="guest",livePoints=null,liveSubmitRequested=false,shareQueue=null;
function el(tag,txt,parent){let n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(parent)parent.append(n);return n}
function error(s){$("error").textContent=s||""}
function typeset(nodes){if(window.MathJax?.typesetPromise)window.MathJax.typesetPromise(nodes).catch(()=>{});else if(window.MathJax?.startup?.promise)window.MathJax.startup.promise.then(()=>window.MathJax.typesetPromise(nodes)).catch(()=>{})}
function sourceURL(f){return "https://github.com/pythonminh/luyen-de-vat-ly/blob/"+(f.sourceCommit||manifest.sourceCommit)+"/"+f.path.split("/").map(encodeURIComponent).join("/")}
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
    if(cmd==="lhmfigure"&&arg){if(/^[0-9a-f]{32}$/.test(arg.value)){let im=el("img",undefined,root);im.className="diagram tikzDiagram";im.alt="Hình TikZ từ đề gốc";im.src="/live-fig/"+arg.value+".png"+(liveToken?"?t="+encodeURIComponent(liveToken):"");im.onerror=()=>im.replaceWith(el("p","Không tải được hình TikZ"));}i=arg.end;continue}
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

function displayChapter(f){if(f.subject==="Toán"&&f.grade==="Lớp 10"&&/^Chương 3:?\s+Hệ thức lượng trong tam giác$/i.test(f.chapter))return "Chương III. Hệ thức lượng trong tam giác";return f.chapter}
function displayLesson(f){let s=f.lesson.replace(/^L\d+C\d+\s*/i,"");if(f.subject==="Toán"&&f.grade==="Lớp 10"&&/^Bài 6[:.]?\s*(?:Định lý Sin định lý Cosin|Định lý Cosin và Định lý Sin)$/i.test(s))return "Bài 6. Định lý Sin và Cosin";return s.replace(/^Bài\s+(\d+)\s*:\s*/i,"Bài $1. ")}
function role(f){let p=f.path.split("/");if(p.includes("_lenh"))return "Mẫu lệnh LaTeX";if(p.includes("tikz"))return "Hình TikZ nguồn";if(/^lt\.tex$/i.test(f.name))return "Lý thuyết";if(/^pp\.tex$/i.test(f.name))return "Phương pháp";return "Bài tập"}
function displayFile(f){let extra=f.path.split("/").slice(5,-1).filter(x=>x!=="de"&&x!=="tikz").join(" / ");let n=f.name==="de.tex"?"Đề bài":f.name==="lt.tex"?"Lý thuyết":f.name==="pp.tex"?"Phương pháp":f.name.replace(/\.tex$/i,"");return (extra?extra+" / ":"")+n}
function lessonKey(f){return [f.subject,f.grade,displayChapter(f),displayLesson(f)].join("\u001f")}
const sorter=new Intl.Collator("vi",{numeric:true,sensitivity:"base"});
function treeRender(){
 let term=$("treeSearch").value.trim().toLocaleLowerCase("vi"),host=$("tree");host.replaceChildren();let map=new Map();
 for(const f of manifest.files){if(term&&![f.path,displayChapter(f),displayLesson(f)].join(" ").toLocaleLowerCase("vi").includes(term))continue;let node=map;for(const part of [f.subject,f.grade,displayChapter(f),displayLesson(f),role(f)]){if(!node.has(part))node.set(part,new Map());node=node.get(part)}node.set(f.id,f)}
 function count(node){let n=0;for(const v of node.values())n+=v instanceof Map?count(v):1;return n}
 function draw(node,parent,depth){let entries=[...node];entries.sort((a,b)=>sorter.compare(a[1] instanceof Map?a[0]:displayFile(a[1]),b[1] instanceof Map?b[0]:displayFile(b[1])));
 for(const [name,value] of entries){if(value instanceof Map){let d=el("details",undefined,parent);d.open=!!term;let s=el("summary",undefined,d);el("span",name,s);el("small",String(count(value)),s);draw(value,d,depth+1)}else{let b=el("button",displayFile(value),parent);b.title=value.path;b.dataset.file=value.id;b.onclick=()=>{setBankDrawer(false);openFile(value)}}}}
 draw(map,host,0);if(!host.children.length)el("p","Không có tệp phù hợp.",host);
}
function setBankDrawer(open){document.body.classList.toggle("bankDrawer",open);$("mobileBank").setAttribute("aria-expanded",String(open));$("bankBackdrop").hidden=!open}
$("mobileBank").onclick=()=>setBankDrawer(!document.body.classList.contains("bankDrawer"));
$("browseBank").onclick=()=>setBankDrawer(true);$("closeBank").onclick=()=>setBankDrawer(false);$("bankBackdrop").onclick=()=>setBankDrawer(false);
window.matchMedia("(max-width:800px)").addEventListener("change",()=>setBankDrawer(false));
async function getFile(f){
 if(cache.has(f.id))return cache.get(f.id);
 let r=await fetch("bank-src/"+f.sha+".tex");if(!r.ok)throw Error("Không tải được "+f.name);
 let raw=await r.text(),parsed=C.parse(raw).map(q=>({...q,fileId:f.id}));let v={raw,rows:parsed};cache.set(f.id,v);return v;
}
function bankMode(){stopClock();closeInk();setBankDrawer(false);student=false;document.body.classList.remove("student","presenting");$("catalogView").hidden=false;$("presentView").hidden=true;$("shareBox").hidden=true;error("")}
function setRows(newRows){rows=newRows;picked=new Set();$("filters").hidden=!rows.length;let d=$("dang");d.replaceChildren(new Option("Mọi dạng bài",""));for(const x of [...new Set(rows.map(q=>q.dang))])d.add(new Option(x,x));$("questionSearch").value="";$("kind").value="";$("level").value="";$("validOnly").checked=false;filter()}
async function openFile(f){
 let seq=++loadSeq;bankMode();active=f;for(let b of $("tree").querySelectorAll("button"))b.classList.toggle("active",b.dataset.file===f.id);
 $("breadcrumb").textContent=[f.subject,f.grade,displayChapter(f),displayLesson(f)].join(" › ");$("lessonTitle").textContent=displayLesson(f)+" · "+displayFile(f);$("loadStatus").textContent="Đang đọc LaTeX…";$("fileActions").hidden=false;if(liveAdmin&&!student){$("sourceLink").href=sourceURL(f);$("editFileLink").href=githubEditURL(f);}$("documentSource").hidden=true;setRows([]);
 try{let data=await getFile(f);if(seq!==loadSeq)return;setRows(data.rows);$("loadStatus").textContent=data.rows.length+" câu · "+data.rows.filter(q=>q.gradable).length+" câu có cấu trúc đáp án hợp lệ (chưa duyệt nội dung).";if(!rows.length){$("documentSource").hidden=false;$("documentSource").textContent=data.raw||"Tệp trống.";}}
 catch(e){if(seq===loadSeq){$("loadStatus").textContent=e.message;error(e.message)}}
}
$("loadLesson").onclick=async()=>{if(!active)return;let seq=++loadSeq;let same=manifest.files.filter(f=>lessonKey(f)===lessonKey(active)&&role(f)==="Bài tập");$("loadStatus").textContent="Đang đọc "+same.length+" tệp…";let data=await Promise.allSettled(same.map(getFile));if(seq!==loadSeq)return;let list=data.filter(x=>x.status==="fulfilled").flatMap(x=>x.value.rows);let seen=new Set();list=list.filter(q=>{let k=q.text+"|"+JSON.stringify(q.options)+"|"+q.answer;if(seen.has(k))return false;seen.add(k);return true});setRows(list);$("documentSource").hidden=true;$("lessonTitle").textContent=displayLesson(active);$("loadStatus").textContent=list.length+" câu sau khi loại trùng nội dung chính xác · "+data.filter(x=>x.status==="rejected").length+" tệp không đọc được."};
function filter(){
 let term=$("questionSearch").value.toLocaleLowerCase("vi").trim();filtered=rows.filter(q=>(!term||[q.text,q.sourceId,q.dang].join(" ").toLocaleLowerCase("vi").includes(term))&&(!$("kind").value||q.kind===$("kind").value)&&(!$("level").value||q.level===$("level").value)&&(!$("dang").value||q.dang===$("dang").value)&&(!$("validOnly").checked||q.gradable));
 let box=$("questionList");box.replaceChildren();if(!rows.length)return;el("p",filtered.length+" / "+rows.length+" câu phù hợp",box).className="muted";
 let shown=0;const addMore=()=>{let batch=filtered.slice(shown,shown+50);for(const q of batch){let card=el("div",undefined,box);card.className="qcard";let label=el("label",undefined,card),ck=el("input",undefined,label);ck.type="checkbox";ck.checked=picked.has(key(q));ck.onchange=()=>ck.checked?picked.add(key(q)):picked.delete(key(q));label.append(" "+(q.sourceId||"Câu "+q.id)+" · "+q.kind+" · "+(q.level||"Chưa gán mức"));el("div",q.dang,card).className="meta";let prev=el("div",undefined,card);prev.className="preview";render(q.text,prev,files.get(q.fileId));if(!q.gradable||q.issues?.length)el("div",(q.issues||[]).join(" · ")||"Tự luận / chưa chấm tự động",card).className="warning";let buttons=el("div",undefined,card);buttons.className="actions";el("button","Chiếu ngay",buttons).onclick=()=>begin([q]);if(liveAdmin&&!student)el("button","Xem lời giải",buttons).onclick=()=>{begin([q]);reveal(true)};el("button","Gửi link",buttons).onclick=()=>{begin([q]);share()};if(liveAdmin&&!student)el("button","Sửa LaTeX",buttons).onclick=()=>editQuestion(q)}shown+=batch.length;if(shown<filtered.length){let more=el("button","Xem thêm "+Math.min(50,filtered.length-shown)+" câu",box);more.onclick=()=>{more.remove();addMore()}}typeset([box])};addMore();
}
for(const id of ["questionSearch","kind","level","dang","validOnly"])$(id).addEventListener(id==="questionSearch"?"input":"change",filter);
function begin(qs){if(!qs.length){error("Chưa có câu để chiếu.");return}queue=orderedQuestions(qs);pos=0;answers={};checkedState={};examMode=false;submitted=false;examToken="";stopClock();document.body.classList.remove("examStudent","submitted");$("catalogView").hidden=true;$("presentView").hidden=false;document.body.classList.add("presenting");setBankDrawer(false);error("");show();window.scrollTo(0,0)}
$("practice").onclick=()=>begin(filtered);$("selected").onclick=()=>begin(rows.filter(q=>picked.has(key(q))));
const kinds=["TN","DS","TLN"],levels=["NB","TH","VD","VDC"];
for(const level of levels)for(const kind of kinds){let label=el("label",kind+" "+level,$("matrix"));label.className="matrixcell";let n=el("input",undefined,label);n.type="number";n.min=0;n.value=0;n.id="m"+kind+level}
$("matrixToggle").onclick=()=>$("matrixPanel").hidden=!$("matrixPanel").hidden;
$("matrixStart").onclick=()=>{let out=[];for(const l of levels)for(const k of kinds){let n=Number($("m"+k+l).value),pool=filtered.filter(q=>q.gradable&&q.kind===k&&q.level===l);if(!Number.isInteger(n)||n<0||n>pool.length){error(k+" "+l+": chỉ có "+pool.length+" câu hợp lệ, yêu cầu "+n);return}for(let i=pool.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}out.push(...pool.slice(0,n))}begin(out.sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)))};

function labelType(k){return {TN:"Trắc nghiệm",DS:"Đúng / Sai",TLN:"Trả lời ngắn",TL:"Tự luận"}[k]||k}
function show(){
 if(liveId&&submitted&&liveRole!=="vip"){guestSummary();return}let q=queue[pos];if(!q)return;shown=false;revealedMode="";$("feedback").replaceChildren();$("feedback").className="";$("shareBox").hidden=true;$("rawView").hidden=true;
 const nav=navigationInfo(queue,pos);
 $("progress").textContent=partName(q.kind)+" · Câu "+nav.partNumber+"/"+(nav.group?.items.length||1)+" · "+labelType(q.kind);
 $("slideCounter").textContent=(nav.rank+1)+" / "+queue.length+(nav.mixed?" · Số gốc "+(pos+1):"");
 $("progress").title="Câu số "+(pos+1)+" trong đề đã lưu";
 document.body.classList.toggle("practiceReview",allowReview()&&examMode&&!submitted);updateReviewButtons();$("reveal").textContent="Đáp án";
 let box=$("question");box.replaceChildren();box.classList.remove("withFigures");box.dataset.kind=q.kind;
 let f=files.get(q.fileId),a=answers[key(q)];$("slideLesson").textContent=f?[f.subject,f.grade,displayLesson(f)].join(" · "):"Bài tập luyện tập";
 if(q.variant!==undefined)el("p","Bài đổi số "+q.variant,box).className="meta";
 let prompt=el("div",undefined,box);prompt.className="questionPrompt";render(q.text,prompt,f);
 function changed(){if(examMode&&deadline&&Date.now()>=deadline){finishExam(true);return}syncSelection();saveExam();updateExamProgress();delete checkedState[key(q)];clearMarks();$("feedback").replaceChildren();revealedMode="";updateReviewButtons();$("reveal").textContent="Đáp án"}
 if(q.kind==="TN"){
   let opts=el("div",undefined,box);opts.className="choiceGrid";
   q.options.forEach((o,i)=>{let l=el("label",undefined,opts);l.className="option";l.dataset.index=i;
     let inp=el("input",undefined,l);inp.type="radio";inp.name="answer";inp.checked=a===i;inp.onchange=()=>{answers[key(q)]=i;changed()};
     let letter=el("span","ABCD"[i],l);letter.className="choiceLetter";let t=el("span",undefined,l);t.className="choiceText";render(o.text,t,f)});
 }else if(q.kind==="DS"){
   let table=el("div",undefined,box);table.className="tfTable";
   let th=el("div",undefined,table);th.className="tfHead";el("span","Mệnh đề",th);el("span","Lựa chọn",th);
   q.options.forEach((o,i)=>{let row=el("div",undefined,table);row.className="tfRow";let d=el("div",undefined,row);d.className="tfText";let idx=el("strong","abcd"[i]+") ",d);render(o.text,d,f);
     let r=el("div",undefined,row);r.className="tf";for(let v of [true,false]){let l=el("label",undefined,r);l.dataset.index=i;l.dataset.value=String(v);let inp=el("input",undefined,l);inp.type="radio";inp.name="tf"+i;inp.checked=a?.[i]===v;inp.onchange=()=>{(answers[key(q)]??={})[i]=v;changed()};let icon=el("span",v?"✓":"✕",l);icon.className="tfIcon";el("span",v?"Đúng":"Sai",l)}
   });
 }else{
   let wrap=el("div",undefined,box);wrap.className="shortWrap";let l=el("label","Đáp án của em",wrap);
   let inp=el(q.kind==="TL"?"textarea":"input",undefined,wrap);inp.id="shortAnswer";l.htmlFor=inp.id;inp.placeholder=q.kind==="TLN"?"Nhập kết quả":"Nhập bài giải để tự đối chiếu";inp.value=a||"";inp.autocomplete="off";if(q.kind==="TLN")inp.inputMode="decimal";inp.oninput=()=>{answers[key(q)]=inp.value;changed()};
 }
 if(!q.gradable&&q.kind!=="TL")el("p","Câu nguồn chưa đủ cấu trúc chấm điểm; cần giáo viên kiểm tra.",box).className="warning";
 if(!student&&q.issues?.length)el("p",q.issues.join(" · "),box).className="warning";
 $("check").disabled=allowReview()&&!q.gradable;$("prev").disabled=nav.rank<=0;$("next").disabled=nav.rank>=queue.length-1;$("variant").disabled=!C.variant(q,0);$("raw").hidden=!liveAdmin||student;$("editLatex").hidden=!liveAdmin||student;$("raw").disabled=!q.raw;$("editLatex").disabled=!q.fileId;$("share").disabled=false;$("shareExam").disabled=!queue.length;updateExamProgress();$("submitExam").hidden=!examMode||submitted;$("submitExam").disabled=liveSubmitRequested;$("studentToc").hidden=!examMode;$("studentPen").hidden=!student;$("reportBtn").hidden=!(allowReview()&&examMode&&submitted);for(const input of box.querySelectorAll("input,textarea"))input.disabled=examMode&&(submitted||liveSubmitRequested);
 layoutFigures(box);$("compileFigure").hidden=student||!liveAdmin||!hasTikz(q);if(!student&&q.figureErrors?.length)el("p",q.figureErrors.join(" · "),box).className="warning";
 $("slideScroll").scrollTop=0;closeInk();resetInk();
 for(const im of box.querySelectorAll("img")){im.tabIndex=0;im.title="Bấm để phóng to hình";im.onclick=()=>openMedia(im);im.onkeydown=e=>{if(e.key==="Enter")openMedia(im)}}
 syncSelection();if(checkedState[key(q)]!==undefined)mark(q,examMode&&submitted);
 typeset([box])
}
function hasTikz(q){return /\\begin\s*\{tikzpicture\}/.test([q.text,q.solution,...(q.options||[]).map(o=>o.text)].join("\n"))}
function layoutFigures(box){
 let prompt=box.querySelector(".questionPrompt");if(!prompt)return;
 let media=[...prompt.querySelectorAll("img.diagram")];if(!media.length)return;
 let content=el("div");content.className="slideQuestionText";let aside=el("aside");aside.className="slideFigurePanel";el("div","HÌNH MINH HỌA",aside).className="figureHeading";
 for(let im of media){let figure=el("figure",undefined,aside);figure.append(im);let z=el("button","Phóng to hình",figure);z.onclick=()=>openMedia(im)}
 for(const grid of prompt.querySelectorAll(".immini")){if(grid.children.length===2&&!grid.children[1].textContent.trim()&&!grid.children[1].querySelector("img,table"))grid.classList.add("figureMoved")}
 for(let n of [...box.childNodes])content.append(n);
 box.append(content,aside);box.classList.add("withFigures");
}
$("compileFigure").onclick=async()=>{let q=queue[pos],index=pos;if(!q||student||!liveAdmin)return;let btn=$("compileFigure");btn.disabled=true;btn.textContent="Đang biên dịch…";try{let r=await liveApi("/api/admin/figure-preview",{question:q},true);if(queue[index]===q){queue[index]=r.question;if(pos===index)show()}}catch(e){error(e.message)}finally{btn.disabled=false;btn.textContent="Biên dịch hình"}};
function syncSelection(){for(const n of $("question").querySelectorAll(".option,.tf label"))n.classList.toggle("chosen",!!n.querySelector("input:checked"))}
function clearMarks(){for(const n of $("question").querySelectorAll(".correct,.incorrect"))n.classList.remove("correct","incorrect")}
function mark(q,revealAll){
 clearMarks();if(!q.gradable)return;let a=answers[key(q)];
 if(q.kind==="TN")for(const n of $("question").querySelectorAll(".option")){let i=Number(n.dataset.index),ok=q.options[i]?.correct;if((revealAll||a===i)&&ok)n.classList.add("correct");else if(a===i&&!ok)n.classList.add("incorrect")}
 if(q.kind==="DS")for(const n of $("question").querySelectorAll(".tf label")){let i=Number(n.dataset.index),v=n.dataset.value==="true",ok=q.options[i]?.correct===v;if((revealAll||a?.[i]===v)&&ok)n.classList.add("correct");else if(a?.[i]===v&&!ok)n.classList.add("incorrect")}
 if(q.kind==="TLN"&&a!==undefined&&a!=="")$("shortAnswer")?.classList.add(C.score(q,a)===1?"correct":"incorrect")
}
function reviewLocked(){const f=$("feedback");f.replaceChildren();f.className="noticePanel";const examVip=liveId&&liveRole==="vip"&&reviewMode==="exam"&&!submitted;el("strong",examVip?"🔒 Chế độ kiểm tra":"🔒 Chỉ dành cho học viên VIP",f);el("p",examVip?"Em sẽ được kiểm tra đáp án và xem lời giải sau khi nộp bài.":"Em cần mã VIP do giáo viên cấp khi bắt đầu đề luyện tập. Liên hệ thầy Minh qua Zalo 0946111107.",f);if(liveId&&liveToken&&liveRole!=="vip")el("button","Nhập mã VIP",f).onclick=openVipDialog;f.scrollIntoView({block:"nearest",behavior:"smooth"})}
function openVipDialog(){if(!liveId||!liveToken||liveRole==="vip")return;$("activateCode").value="";$("activateStatus").textContent="";$("activateVipDialog").showModal();$("activateCode").focus()}
$("cancelActivateVip").onclick=()=>$("activateVipDialog").close();
$("activateVipForm").onsubmit=async e=>{e.preventDefault();if(!liveId||!liveToken)return;if(liveBusy){$("activateStatus").textContent="Đang đồng bộ bài làm. Hãy bấm lại.";return}let btn=$("activateVipForm").querySelector("button[type=submit]");if(btn.disabled)return;btn.disabled=true;liveBusy=true;try{let r=await liveApi("/api/live/activate-vip",{token:liveToken,session:liveId,vip_code:$("activateCode").value.trim()});if(r.role!=="vip")throw Error("Chưa xác thực VIP");liveRole="vip";addLiveFiles(r);$("activateVipDialog").close();$("activateCode").value="";if(r.submitted){document.body.classList.remove("guestFinished");$("guestResult").hidden=true;pos=r.pos||0;acceptLive(r)}else{updateReviewButtons();$("feedback").replaceChildren();liveMessage("✓ Đã mở quyền VIP");}}catch(e){$("activateStatus").textContent=e.message}finally{btn.disabled=false;liveBusy=false;if(!submitted)syncLive()}};
function updateReviewButtons(){const allowed=allowReview();for(const [id,label] of [["check","Kiểm tra đáp án"],["solution","Xem lời giải"]]){let b=$(id);b.hidden=false;b.classList.toggle("reviewLocked",!allowed);b.textContent=(allowed?"":"🔒 ")+label;b.title=allowed?label:"Xem điều kiện mở khóa VIP";b.setAttribute("aria-label",b.textContent)}$("reveal").hidden=!allowed;}
function allowReview(){if(liveAdmin&&!student&&!liveId)return true;return Boolean(liveId&&liveToken&&liveRole==="vip"&&(submitted||reviewMode==="practice"))}
async function loadReview(){let q=queue[pos],i=pos;if(!q||!allowReview())return false;if(liveId&&!submitted){try{let r=await liveApi("/api/live/review-question",{token:liveToken,pos:i});if(pos!==i||submitted||!allowReview())return false;queue[i]=r.question}catch(e){error(e.message);return false}}return true}
async function reveal(withSolution){
 if(!await loadReview())return;let q=queue[pos];let mode=withSolution?"solution":"answer",f=$("feedback");
 if(revealedMode===mode){f.replaceChildren();f.className="";revealedMode="";$("solution").textContent="Xem lời giải";$("reveal").textContent="Đáp án";clearMarks();if(checkedState[key(q)]!==undefined)mark(q,false);return}
 f.replaceChildren();f.className="solutionPanel";revealedMode=mode;
 $("solution").textContent=withSolution?"Ẩn lời giải":"Xem lời giải";$("reveal").textContent=withSolution?"Đáp án":"Ẩn đáp án";
 if(q.gradable){el("strong","Đáp án nguồn: "+C.answer(q),f).className="answerHeading";mark(q,true)}else if(q.kind!=="TL")el("strong","Chưa có đáp án chấm tự động",f);
 if(withSolution){el("h3","LỜI GIẢI CHI TIẾT",f);let d=el("div",undefined,f);render(q.solution||"Chưa có lời giải trong nguồn.",d,files.get(q.fileId));for(const im of d.querySelectorAll("img"))im.onclick=()=>openMedia(im)}
 shown=true;typeset([f]);f.scrollIntoView({block:"nearest",behavior:"smooth"})
}
$("check").onclick=async()=>{if(!allowReview()){reviewLocked();return}if(!await loadReview())return;let q=queue[pos];let a=answers[key(q)],f=$("feedback");if(a===undefined||a===""||(q.kind==="DS"&&Object.keys(a).length!==4)){f.className="noticePanel";f.textContent="Hãy trả lời đầy đủ trước khi kiểm tra.";return}
 let s=C.score(q,a);checkedState[key(q)]=s;revealedMode="";$("solution").textContent="Xem lời giải";$("reveal").textContent="Đáp án";mark(q,false);f.className=s===1?"resultPanel good":s===0?"resultPanel bad":"resultPanel partial";f.textContent=s===null?"Tự đối chiếu":s===1?"✓ Chính xác!":s===0?"✕ Chưa đúng.":"Đúng một phần · "+String(s).replace(".",",");f.scrollIntoView({block:"nearest",behavior:"smooth"})};
$("reveal").onclick=()=>reveal(false);$("solution").onclick=()=>allowReview()?reveal(true):reviewLocked();$("prev").onclick=()=>moveQuestion(-1);$("next").onclick=()=>moveQuestion(1);
$("raw").onclick=()=>{if(!liveAdmin||student)return;let q=queue[pos];if(!q)return;$("rawView").textContent=q.raw||"";$("rawView").hidden=!$("rawView").hidden};
$("variant").onclick=()=>{if(!queue[pos])return;let q=C.variant(queue[pos],Math.floor(Math.random()*100000));if(!q)return;queue[pos]=q;show()};
$("full").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{error("Dùng F11 để toàn màn hình.")}};
$("back").onclick=bankMode;$("home").onclick=()=>{if(student)location.href=location.pathname;else{bankMode();if(matchMedia("(max-width:800px)").matches)setBankDrawer(true)}};
document.addEventListener("keydown",e=>{if(student||$("presentView").hidden||!$("inkLayer").hidden||$("tocDialog").open||$("mediaDialog").open||["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName))return;if(e.key==="ArrowRight")$("next").click();if(e.key==="ArrowLeft")$("prev").click();if(e.key==="Escape"&&!document.fullscreenElement)bankMode()});
function link(q){let u=new URL(location.href);u.search="";u.hash="";if(q.fileId){u.searchParams.set("file",q.fileId);u.searchParams.set("q",q.id)}else{u.searchParams.set("lesson","boyle-khoi12");u.searchParams.set("q",q.id)}if(q.variant!==undefined)u.searchParams.set("v",q.variant);return u.href}

function sharePanel(url,title,msg){
 $("shareTitle").textContent=title;$("shareBox").hidden=false;$("shareUrl").value=url;$("openStudent").href=url;$("shareStatus").textContent=msg;
 let target=$("qr");target.replaceChildren();
 try{if(window.QRCode&&new TextEncoder().encode(url).length<=2400)new window.QRCode(target,{text:url,width:url.length>700?560:300,height:url.length>700?560:300,correctLevel:window.QRCode.CorrectLevel.L});else el("p","Link dài hoặc không tải được bộ tạo QR. Hãy sao chép link gửi Zalo.",target)}catch{el("p","Không tạo được QR; sử dụng link.",target)}
 $("shareBox").scrollIntoView({block:"start",behavior:"smooth"});
}
function share(){let q=queue[pos];if(!q)return;if(liveAdmin&&!student){shareExam([q]);return}error("Chỉ ADMIN được giao đề có phân quyền.");return;sharePanel(link(q),"Gửi câu đang chiếu","Học sinh mở đúng câu và số liệu đang chiếu.")}
function shareExam(qs=queue){
 if(!liveAdmin||student){error("Chỉ ADMIN được giao đề có phân quyền.");return}try{shareQueue=Array.isArray(qs)?qs:queue;if(!shareQueue.length||shareQueue.length>500)throw Error("Chọn từ 1 đến 500 câu.");$("examSettingsCount").textContent=shareQueue.length+" câu · Giữ nguyên nội dung và số liệu";$("shuffleSettings").hidden=!liveAdmin;$("examMinutes").value=shareQueue.length===1?5:shareQueue.some(q=>files.get(q.fileId)?.subject==="Toán")?90:45;$("examSettings").showModal()}
 catch(e){error(e.message);alert(e.message)}
}
$("cancelSettings").onclick=()=>$("examSettings").close();
$("examForm").onsubmit=async e=>{e.preventDefault();if(!liveAdmin||student)return;try{let m=Number($("examMinutes").value),title=$("examTitle").value.trim()||"Bài luyện tập";if(!Number.isInteger(m)||m<1||m>180)throw Error("Thời gian phải từ 1 đến 180 phút.");if(liveAdmin){const submitButton=$("examForm").querySelector("button[type=submit]");if(submitButton.disabled)return;submitButton.disabled=true;submitButton.textContent="Đang chuẩn bị đề…";let r;try{r=await liveApi("/api/admin/create",{title,minutes:m,questions:shareQueue||queue,review_mode:$("reviewMode").value,shuffle:{questions:$("shuffleQuestions").checked,options:$("shuffleOptions").checked,tf:$("shuffleTF").checked}},true)}finally{submitButton.disabled=false;submitButton.textContent="Tạo link đề"};$("examSettings").close();sharePanel(r.url,"Giao đề có ADMIN · "+(shareQueue||queue).length+" câu","Theo dõi trực tiếp và lưu kết quả SQLite. Mở ADMIN để xem.");return}}
catch(e){alert(e.message)}};
$("share").onclick=share;$("shareExam").onclick=()=>shareExam(queue);
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("shareUrl").value);$("shareStatus").textContent="Đã sao chép link."}catch{$("shareUrl").focus();$("shareUrl").select();$("shareStatus").textContent="Nhấn Ctrl+C hoặc giữ để sao chép."}};
function examStorageKey(){return liveId?"lhm-live:"+liveId:"lhm-exam-v2:"+examToken+"|"+duration+"|"+examTitle+(reviewMode==="practice"?"|practice":"")}
function saveExam(){if(!examMode||!examToken)return;try{localStorage.setItem(examStorageKey(),JSON.stringify({answers,submitted,pos,startedAt,deadline,finishedAt,studentInfo,liveToken,liveSeq,liveSubmitRequested}))}catch{}if(liveToken&&!submitted)syncLive()}
function updateExamProgress(){if(!examMode)return;let nav=navigationInfo(queue,pos),n=queue.filter(q=>C.complete(q,answers[key(q)])).length;$("slideCounter").textContent=(liveVersion?"Mã "+liveVersion+" · ":"")+(nav.rank+1)+"/"+queue.length+" · Đã làm "+n+"/"+queue.length+(nav.mixed?" · Số gốc "+(pos+1):"");}
let pilotPromise;
async function getSharedQuestion(f,id,v){
 let q;if(f){let entry=files.get(f);if(!entry)throw Error("Tệp trong link không còn ở phiên bản ngân hàng này.");q=(await getFile(entry)).rows.find(x=>x.id===id)}
 else{pilotPromise??=fetch("lessons/boyle-khoi12.json").then(r=>{if(!r.ok)throw Error("Không tải được bài cũ.");return r.json()});q=(await pilotPromise).find(x=>x.id===id)}
 if(!q)throw Error("Không tìm thấy câu "+id+".");if(v!==undefined&&v!==null){q=C.variant(q,v);if(!q)throw Error("Mã đổi số không hợp lệ.")}
 return q;
}
function studentMode(){student=true;for(let id of ["sourceLink","editFileLink","syncGuide","raw","editLatex"])$(id).hidden=true;document.body.classList.add("student");$("catalogView").hidden=true;$("presentView").hidden=false;}

function stopClock(){if(clockTimer!==null){clearInterval(clockTimer);clockTimer=null}$("clockBox").hidden=true}
function tickClock(){if(!startedAt)return;let now=Date.now(),end=finishedAt||now;
 let sec=examMode?C.remaining(deadline,end):Math.max(0,Math.floor((end-startedAt)/1000));
 $("examClock").textContent=C.formatTime(sec);$("clockBox").classList.toggle("urgent",examMode&&!submitted&&sec<=60);
 if(examMode&&!submitted&&sec===0)finishExam(true)
}
function startClock(){stopClock();$("clockBox").hidden=false;$("clockLabel").textContent=examMode?"Còn lại":"Đã làm";tickClock();if(!submitted)clockTimer=setInterval(tickClock,500)}
function summary(){if(liveId&&submitted&&liveRole!=="vip"){guestSummary();return}const f=$("feedback");f.replaceChildren();f.className="solutionPanel";let r=C.examReport(queue,answers,key);if(liveId)r.points=livePoints;el("h3","ĐÃ NỘP BÀI",f);el("p","Đã làm "+r.done+"/"+r.total+" câu · "+C.formatTime(Math.max(0,Math.floor(((finishedAt||Date.now())-startedAt)/1000))),f);el("strong",r.points===null?"Đề cần tự chấm":"Điểm luyện tập: "+r.points.toFixed(2).replace(".",",")+" / 10",f);let b=el("button","Xem báo cáo chi tiết",f);b.onclick=openReport;f.scrollIntoView({block:"nearest",behavior:"smooth"})}
function finishExam(auto=false){if(!examMode||submitted||!startedAt)return;if(liveId){if(liveSubmitRequested)return;liveSubmitRequested=true;for(const input of $("question").querySelectorAll("input,textarea"))input.disabled=true;$("submitExam").disabled=true;liveMessage("Đang gửi bài nộp tới máy chủ…");saveExam();return}submitted=true;finishedAt=auto?Math.min(Date.now(),deadline):Date.now();document.body.classList.add("submitted");for(const q of queue)checkedState[key(q)]=C.score(q,answers[key(q)]);saveExam();if(clockTimer!==null){clearInterval(clockTimer);clockTimer=null}tickClock();show();summary();openReport()}
$("submitExam").onclick=()=>{if(!examMode||submitted)return;let n=queue.filter(q=>C.complete(q,answers[key(q)])).length;if(confirm("Nộp đề "+queue.length+" câu? Đã trả lời "+n+" câu. Sau khi nộp không sửa đáp án."))finishExam(false)};
function openReport(){if(!allowReview()||examMode&&!submitted)return;let r=C.examReport(queue,answers,key);if(liveId)r.points=livePoints;let secs=Math.max(0,Math.floor(((finishedAt||Date.now())-(startedAt||Date.now()))/1000));reportData={...r,secs,title:examMode?examTitle:"Bài tập luyện tập",name:studentInfo.name,cls:studentInfo.cls};let b=$("reportContent");b.replaceChildren();
 el("h3",reportData.title,b);if(reportData.name)el("p",reportData.name+" · "+reportData.cls,b);let stats=el("div",undefined,b);stats.className="reportStats";
 for(let [label,val] of [["Điểm luyện tập",r.points===null?"—":r.points.toFixed(2).replace(".",",")+"/10"],["Đã làm",r.done+"/"+r.total],["Đúng",r.correct],["Sai",r.wrong],["Đúng một phần",r.partial],["Thời gian",C.formatTime(secs)]]){let card=el("div",undefined,stats);el("small",label,card);el("strong",String(val),card)}
 let table=el("table",undefined,b);table.className="reportTable";let hr=el("tr",undefined,el("thead",undefined,table));for(let h of ["Câu","Loại","Đã chọn","Đáp án","Kết quả"])el("th",h,hr);let body=el("tbody",undefined,table);for(let x of r.rows){let tr=el("tr",undefined,body);for(let v of [x.number,x.kind,x.given||"—",x.expected||"—",x.status])el("td",String(v),tr)}
 el("p","Điểm luyện tập tính theo các câu chấm được, trọng số bằng nhau. "+r.ungraded+" câu tự đối chiếu. "+(liveId?"Báo cáo được đồng bộ khi có kết nối máy chủ.":"Báo cáo không tự gửi về giáo viên."),b).className="muted";$("reportStatus").textContent="";$("reportDialog").showModal()
}
$("reportBtn").onclick=openReport;$("closeReport").onclick=()=>$("reportDialog").close();
function reportText(r){return ["LỚP HỌC THẦY MINH",r.title,r.name&&("Học sinh: "+r.name+" · "+r.cls),"Điểm luyện tập: "+(r.points===null?"Tự chấm":r.points.toFixed(2).replace(".",",")+"/10"),"Đã làm: "+r.done+"/"+r.total,"Thời gian: "+C.formatTime(r.secs),"Đúng: "+r.correct+" · Sai: "+r.wrong+" · Một phần: "+r.partial,...r.rows.map(x=>"Câu "+x.number+" ("+x.kind+"): "+(x.given||"—")+" | Đáp án "+(x.expected||"—")+" | "+x.status)].filter(Boolean).join("\n")}
$("copyReport").onclick=async()=>{if(!reportData)return;try{await navigator.clipboard.writeText(reportText(reportData));$("reportStatus").textContent="Đã sao chép. Dán vào Zalo gửi giáo viên."}catch{$("reportStatus").textContent="Không sao chép được; dùng nút tải CSV."}};
$("downloadReport").onclick=()=>{if(!reportData)return;let r=reportData,escape=v=>{let s=String(v??"");if(/^\s*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'},rows=[["Tên đề",r.title],["Học sinh",r.name],["Lớp",r.cls],["Điểm",r.points===null?"":r.points.toFixed(2)],["Thời gian",C.formatTime(r.secs)],["Câu","Loại","Đã chọn","Đáp án","Kết quả"],...r.rows.map(x=>[x.number,x.kind,x.given,x.expected,x.status])],blob=new Blob(["\ufeff"+rows.map(a=>a.map(escape).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=el("a",undefined,document.body);a.href=url;a.download="Bao-cao-Lop-Hoc-Thay-Minh.csv";a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$("studentToc").onclick=()=>$("toc").click();
async function shared(p){
 let hp=new URLSearchParams(location.hash.slice(1));if(p.has("session"))return openLive(p.get("session"));let token=hp.get("de"),file=p.get("file"),id=p.get("q"),lesson=p.get("lesson");
 if(!token&&!file&&!lesson&&!id)return false;throw Error("Hãy dùng link đề do ADMIN tạo. Link luyện tập công khai không có xác thực VIP.");
 studentMode();
 if(token){let entries=C.decodeExam(token),loaded=[];$("progress").textContent="Đang tải đề "+entries.length+" câu…";
   const groups=new Map();for(const entry of entries){let f=entry.fileId||"pilot";if(!groups.has(f))groups.set(f,[]);groups.get(f).push(entry)}
   // Load each source once, then reconstruct the exact original order.
   for(let i=0;i<entries.length;i+=6)loaded.push(...await Promise.all(entries.slice(i,i+6).map(e=>getSharedQuestion(e.fileId,e.id,e.variant))));
   examMode=true;reviewMode=hp.get("mode")==="practice"?"practice":"exam";examToken=token;queue=loaded;pos=navigationOrder(queue)[0]??0;answers={};checkedState={};submitted=false;duration=Number(hp.get("m")||45);if(!Number.isInteger(duration)||duration<1||duration>180)throw Error("Thời gian đề không hợp lệ.");examTitle=(hp.get("title")||"Bài luyện tập").slice(0,100);startedAt=0;deadline=0;finishedAt=0;studentInfo={name:"",cls:""};
   try{let old=JSON.parse(localStorage.getItem(examStorageKey())||"null");if(old&&typeof old.answers==="object"&&old.answers){answers=old.answers;submitted=old.submitted===true;pos=Math.max(0,Math.min(queue.length-1,Number.isInteger(old.pos)?old.pos:0));startedAt=Number(old.startedAt)||0;deadline=startedAt?startedAt+duration*60000:0;finishedAt=Number(old.finishedAt)||0;studentInfo=old.studentInfo||studentInfo}}catch{}
   document.body.classList.add("examStudent");document.body.classList.toggle("submitted",submitted);if(submitted)for(const q of queue)checkedState[key(q)]=C.score(q,answers[key(q)]);
   if(startedAt){show();startClock();if(submitted)summary()}else{$("startTitle").textContent=examTitle;$("startInfo").textContent=queue.length+" câu · "+duration+" phút";$("presentView").hidden=true;$("startDialog").showModal()}return true;
 }
 if(!id||(!file&&lesson!=="boyle-khoi12"))throw Error("Link bài tập không hợp lệ.");
 queue=[await getSharedQuestion(file,id,p.get("v"))];pos=0;answers={};checkedState={};examMode=false;submitted=false;startedAt=Date.now();finishedAt=0;show();startClock();return true;
}
$("startDialog").addEventListener("cancel",e=>e.preventDefault());$("startForm").onsubmit=async e=>{e.preventDefault();let name=$("studentName").value.trim(),cls=$("studentClass").value.trim();if(!name||!cls)return;studentInfo={name,cls};if(liveId){try{let btn=$("startForm").querySelector("button[type=submit]");if(btn.disabled)return;btn.disabled=true;let r;try{r=await liveApi("/api/live/join",{session:liveId,name,cls,vip_code:$("vipCode").value.trim()})}finally{btn.disabled=false}liveToken=r.token;liveRole=r.role;reviewMode=r.review_mode||"exam";liveVersion=r.version_code||"";queue=r.questions;pos=navigationOrder(queue)[0]??0;addLiveFiles(r);startedAt=r.started;deadline=r.deadline;liveSeq=0;startLiveHeartbeat()}catch(e){alert(e.message);return}}else{startedAt=Date.now();deadline=startedAt+duration*60000}saveExam();$("startDialog").close();$("presentView").hidden=false;show();startClock()};
function zoomText(delta){fontScale=Math.max(.75,Math.min(1.65,Math.round((fontScale+delta)*100)/100));$("presentView").style.setProperty("--font-scale",fontScale)}
$("fontUp").onclick=()=>zoomText(.1);$("fontDown").onclick=()=>zoomText(-.1);
function tocGroups(qs){
 const groups=[{kind:"TN",title:"PHẦN I. TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN",items:[]},{kind:"DS",title:"PHẦN II. TRẮC NGHIỆM ĐÚNG / SAI",items:[]},{kind:"TLN",title:"PHẦN III. TRẢ LỜI NGẮN",items:[]},{kind:"TL",title:"PHẦN IV. TỰ LUẬN",items:[]}];
 qs.forEach((q,i)=>{let group=groups.find(g=>g.kind===q.kind);if(!group){group=groups.find(g=>g.kind==="OTHER");if(!group){group={kind:"OTHER",title:"CÂU HỎI KHÁC",items:[]};groups.push(group)}}group.items.push({q,i})});
 return groups.filter(g=>g.items.length);
}
function orderedQuestions(qs){return tocGroups(qs).flatMap(g=>g.items.map(x=>x.q))}
function navigationOrder(qs){return tocGroups(qs).flatMap(g=>g.items.map(x=>x.i))}
function navigationInfo(qs,index){
 const groups=tocGroups(qs),order=groups.flatMap(g=>g.items.map(x=>x.i));
 const rank=order.indexOf(index),group=groups.find(g=>g.items.some(x=>x.i===index));
 return {order,rank,group,partNumber:group?group.items.findIndex(x=>x.i===index)+1:0,mixed:order.some((x,i)=>x!==i)}
}
function moveQuestion(delta){const info=navigationInfo(queue,pos),next=info.order[info.rank+delta];if(info.rank<0||next===undefined)return;pos=next;saveExam();show()}
function partName(kind){return {TN:"Phần I",DS:"Phần II",TLN:"Phần III",TL:"Phần IV"}[kind]||"Phần khác"}
$("toc").onclick=()=>{
 if(!queue.length)return;
 let g=$("tocGrid");g.replaceChildren();let canReview=allowReview();
 let count=queue.filter(q=>C.complete(q,answers[key(q)])).length;
 $("tocSummary").textContent=queue.length+" câu · Đã làm "+count+"/"+queue.length+" · Số câu tính riêng từng phần";
 let legend=$("tocLegend");legend.replaceChildren();
 for(let [cls,label] of [["answered","Đã làm"],["empty","Chưa làm"],["current","Đang xem"],...(canReview?[["correct","Đúng"],["incorrect","Sai"],["partial","Một phần"]]:[])]){
  let item=el("span",undefined,legend);let dot=el("i",undefined,item);dot.className=cls;item.append(label);
 }
 for(let group of tocGroups(queue)){
  let section=el("section",undefined,g);section.className="tocSection";section.dataset.kind=group.kind;
  let head=el("div",undefined,section);head.className="tocSectionHead";
  el("h3",group.title,head);let done=group.items.filter(({q})=>C.complete(q,answers[key(q)])).length;
  el("span",done+"/"+group.items.length+" đã làm",head).className="tocCount";
  let grid=el("div",undefined,section);grid.className="tocQuestionGrid";
  for(let [sectionIndex,{q,i}] of group.items.entries()){
   let b=el("button",String(sectionIndex+1),grid),s=checkedState[key(q)],complete=C.complete(q,answers[key(q)]);
   b.type="button";b.classList.add("tocQuestion");if(complete)b.classList.add("answered");
   if(canReview){if(s===1)b.classList.add("correct");else if(s===0)b.classList.add("incorrect");else if(s!==undefined&&s!==null)b.classList.add("partial")}
   if(i===pos){b.classList.add("current");b.setAttribute("aria-current","true")}
   let status=canReview&&s===1?"Đúng":canReview&&s===0?"Sai":canReview&&s!==undefined&&s!==null?"Một phần":complete?"Đã làm":"Chưa làm";
   b.setAttribute("aria-label",partName(q.kind)+" · Câu "+(sectionIndex+1)+" · Số trong đề lưu "+(i+1)+" · "+status);
   b.title=b.getAttribute("aria-label");
   b.onclick=()=>{pos=i;saveExam();$("tocDialog").close();show()};
  }
 }
 $("tocDialog").showModal();g.querySelector(".current")?.scrollIntoView({block:"nearest"});
};
$("closeToc").onclick=()=>$("tocDialog").close();
function openMedia(im){let b=$("mediaContent");b.replaceChildren();let img=el("img",undefined,b);img.src=im.src;img.alt=im.alt||"Hình minh họa";$("mediaDialog").showModal()}
$("mediaClose").onclick=()=>$("mediaDialog").close();
let inkColor="#194fb0",eraser=false,strokes=[],stroke=null,inkW=0,inkH=0;
const canvas=$("inkCanvas");
function redrawInk(){let ctx=canvas.getContext("2d");if(!ctx)return;ctx.setTransform(canvas.width/Math.max(1,inkW),0,0,canvas.height/Math.max(1,inkH),0,0);ctx.clearRect(0,0,inkW,inkH);for(const s of [...strokes,...(stroke?[stroke]:[])]){ctx.globalCompositeOperation=s.erase?"destination-out":"source-over";ctx.strokeStyle=s.color;ctx.fillStyle=s.color;ctx.lineWidth=s.erase?22:3.2;ctx.lineCap="round";ctx.lineJoin="round";ctx.beginPath();let p=s.points[0];ctx.moveTo(p.x*inkW,p.y*inkH);for(let v of s.points)ctx.lineTo(v.x*inkW,v.y*inkH);if(s.points.length===1)ctx.lineTo(p.x*inkW+.1,p.y*inkH+.1);ctx.stroke()}ctx.globalCompositeOperation="source-over"}
function sizeInk(){if($("inkLayer").hidden)return;let r=canvas.getBoundingClientRect();inkW=Math.max(1,r.width);inkH=Math.max(1,r.height);canvas.width=Math.round(inkW*devicePixelRatio);canvas.height=Math.round(inkH*devicePixelRatio);redrawInk()}
function resetInk(){strokes=[];stroke=null;redrawInk()}
function closeInk(){if(!$("inkLayer").hidden){$("inkLayer").hidden=true;stroke=null}}
$("pen").onclick=()=>{$("inkLayer").hidden=false;sizeInk()};$("studentPen").onclick=()=>$("pen").click();
$("inkClose").onclick=closeInk;$("inkClear").onclick=resetInk;$("inkUndo").onclick=()=>{strokes.pop();redrawInk()};
$("inkErase").onclick=()=>{eraser=!eraser;$("inkErase").classList.toggle("active",eraser)};
for(let b of document.querySelectorAll(".inkColor"))b.onclick=()=>{inkColor=b.dataset.color;eraser=false;$("inkErase").classList.remove("active");for(let x of document.querySelectorAll(".inkColor"))x.classList.toggle("active",x===b)};
function inkPoint(e){let r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)/Math.max(1,r.width),y:(e.clientY-r.top)/Math.max(1,r.height)}}
canvas.onpointerdown=e=>{if(stroke)return;canvas.setPointerCapture(e.pointerId);stroke={pointer:e.pointerId,color:inkColor,erase:eraser,points:[inkPoint(e)]};redrawInk()};
canvas.onpointermove=e=>{if(stroke?.pointer===e.pointerId){stroke.points.push(inkPoint(e));redrawInk()}};
function endInk(e){if(stroke?.pointer===e.pointerId){strokes.push(stroke);stroke=null;redrawInk()}}
canvas.onpointerup=endInk;canvas.onpointercancel=endInk;window.addEventListener("resize",sizeInk);


async function liveApi(path,data,longTask=false){
 const res=await fetch(path,{...(typeof AbortSignal.timeout==="function"?{signal:AbortSignal.timeout(longTask?600000:15000)}:{}),method:data===undefined?"GET":"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},...(data===undefined?{}:{body:JSON.stringify(data)})});
 let r;try{r=await res.json()}catch{throw Error("Không kết nối được máy chủ lớp học.")}
 if(!res.ok)throw Error(r.error||"Máy chủ báo lỗi");return r;
}
function liveMessage(s){$("liveStatus").hidden=false;$("liveStatus").textContent=s}
async function detectLive(){liveAdmin=false;try{let r=await liveApi("/api/admin/status");liveAdmin=r.admin===true}catch{}$("adminLink").hidden=!liveAdmin;for(let id of ["sourceLink","editFileLink","syncGuide","raw","editLatex"])$(id).hidden=!liveAdmin}
function startLiveHeartbeat(){if(liveTimer!==null)clearInterval(liveTimer);liveTimer=setInterval(()=>{if(liveToken)syncLive()},4000);window.addEventListener("online",syncLive)}

function addLiveFiles(r){for(const f of r.files||[])files.set(f.id,f)}
function guestSummary(){
 stopClock();closeInk();resetInk();queue=[];answers={};checkedState={};reportData=null;for(const id of ["reportDialog","tocDialog","mediaDialog"])if($(id).open)$(id).close();$("tocGrid").replaceChildren();$("reportContent").replaceChildren();$("mediaContent").replaceChildren();
 document.body.classList.add("guestFinished");$("presentView").hidden=false;$("question").replaceChildren();$("feedback").replaceChildren();$("rawView").replaceChildren();$("shareBox").hidden=true;
 $("progress").textContent="Đã nộp bài";$("slideLesson").textContent=examTitle;$("slideCounter").textContent="";
 let box=$("guestResult");box.hidden=false;box.replaceChildren();el("h2","BÀI LÀM ĐÃ ĐƯỢC LƯU",box);el("p","Điểm của em",box);el("strong",livePoints===null?"Chờ giáo viên chấm":Number(livePoints).toFixed(2).replace(".",",")+" / 10",box);el("p","Tài khoản khách chỉ xem tổng điểm. VIP được xem lại đề và lời giải.",box);el("button","Nhập mã VIP",box).onclick=openVipDialog;
}
function acceptLive(r){
 addLiveFiles(r);liveRole=r.role||"guest";liveVersion=r.version_code||liveVersion;livePoints=r.points??null;
 if(r.submitted){submitted=true;liveSubmitRequested=false;finishedAt=r.finished;document.body.classList.add("submitted");if(liveRole==="vip"){queue=r.questions||queue;answers=r.answers||{};for(const q of queue)checkedState[key(q)]=C.score(q,answers[key(q)]);pos=Math.min(pos,Math.max(0,queue.length-1));show();summary()}else guestSummary();
 try{localStorage.setItem(examStorageKey(),JSON.stringify({liveToken,liveSeq,submitted:true}))}catch{}
 if(liveTimer!==null){clearInterval(liveTimer);liveTimer=null}if(clockTimer!==null){clearInterval(clockTimer);clockTimer=null}
 }
}
async function syncLive(){
 if(!liveToken||submitted)return;if(liveBusy){livePending=true;return}liveBusy=true;livePending=false;
 try{let seq=++liveSeq,r=await liveApi("/api/live/progress",{token:liveToken,seq,answers,pos,submit:liveSubmitRequested});
 liveMessage(r.submitted?"✓ Máy chủ đã lưu bài nộp":"✓ Đã đồng bộ với ADMIN");if(r.submitted)acceptLive(r);else if(r.deadline)deadline=r.deadline}
 catch(e){liveMessage("Chưa đồng bộ · "+e.message+" · sẽ thử lại")}
 finally{liveBusy=false;if(livePending&&!submitted)syncLive()}
}
async function openLive(id){
 if(!/^[a-f0-9]{16}$/.test(id||""))throw Error("Mã đề không hợp lệ.");
 let r=await liveApi("/api/live/exam/"+id);liveId=id;examToken=id;examMode=true;studentMode();queue=[];duration=r.minutes;examTitle=r.title;answers={};checkedState={};pos=0;startedAt=0;deadline=0;finishedAt=0;submitted=false;
 document.body.classList.add("examStudent");let old=null;try{old=JSON.parse(localStorage.getItem(examStorageKey())||"null")}catch{}
 if(old?.liveToken){
   try{let s=await liveApi("/api/live/resume",{token:old.liveToken,session:id});liveToken=old.liveToken;liveRole=s.role||"guest";reviewMode=s.review_mode||"exam";liveVersion=s.version_code||"";studentInfo=s.student;startedAt=s.started;deadline=s.deadline;finishedAt=s.finished||0;liveSeq=s.seq||0;pos=s.pos||0;addLiveFiles(s);queue=s.questions||[];answers=s.answers||{};if(s.submitted){acceptLive(s);return true}
    pos=Math.max(0,Math.min(queue.length-1,pos));show();startClock();startLiveHeartbeat();if(old.liveSubmitRequested&&!submitted){liveSubmitRequested=true;show();syncLive()}return true}
   catch(e){liveMessage("Không khôi phục được bài cũ: "+e.message);throw e}
 }
 $("vipField").hidden=false;$("startTitle").textContent=examTitle;$("startInfo").textContent=r.count+" câu · "+duration+" phút · "+(r.review_mode==="practice"?"Luyện tập (VIP xem từng lời giải)":"Kiểm tra")+" · ADMIN theo dõi trực tiếp";
 $("startDialog").querySelector(".muted").textContent="Khách chỉ xem tổng điểm; VIP nhập mã riêng để xem đề và lời giải sau khi nộp. Họ tên, lớp và kết quả lưu tại máy chủ giáo viên.";
 $("presentView").hidden=true;$("startDialog").showModal();return true;
}

let editContext=null;
function encodedPath(f){return f.path.split("/").map(encodeURIComponent).join("/")}
function githubEditURL(f){return "https://github.com/pythonminh/luyen-de-vat-ly/edit/main/"+encodedPath(f)}
function snapshotLink(f,q){return sourceURL(f)+(q?.lineStart?"#L"+q.lineStart+"-L"+q.lineEnd:"")}
function checkDraft(text,original){
 let parsed=C.parse(text);
 if(parsed.length!==1||parsed[0].raw.trim()!==text.trim())throw Error("Chỉ nhập đúng một khối ex hoặc bt, không thêm câu hoặc nội dung ngoài khối.");
 let q=parsed[0];if(q.kind!==original.kind)throw Error("Loại câu đã thay đổi. Cần sửa và kiểm tra thủ công trên GitHub.");
 if(q.kind!=="TL"&&!q.gradable)throw Error("Cấu trúc đáp án không hợp lệ.");
 if(!q.solution.trim())throw Error("Cần có lời giải trong \\loigiai.");
 if(q.issues.some(x=>/Thiếu|Nhiều lệnh|thiếu dấu/.test(x)))throw Error(q.issues.join(" · "));
 return q;
}
async function editQuestion(q){
 if(!liveAdmin||student||!q)return;let f=files.get(q.fileId);if(!f){error("Câu này không có tệp LaTeX nguồn trong danh mục.");return}
 try{
  let data=await getFile(f),original=data.rows.find(x=>x.id===q.id);
  if(!original||!Number.isInteger(original.sourceStart)||data.raw.slice(original.sourceStart,original.sourceEnd)!==original.raw)throw Error("Không xác định được chính xác vị trí câu gốc.");
  editContext={f,data,original};
  $("editPath").textContent=f.path;$("editLocation").textContent=(original.sourceId||"Câu "+original.id)+" · Dòng "+original.lineStart+"–"+original.lineEnd+(q.variant!==undefined?" · Đang sửa số liệu gốc, không phải biến thể.":"");
  $("editSnapshot").href=snapshotLink(f,original);$("editGithub").href=githubEditURL(f);
  $("editText").value=original.raw;$("editStatus").textContent="Đang mở bản học liệu đã xuất bản. Chưa thay đổi tệp gốc.";$("latexEditor").showModal();await loadDraftHistory()
 }catch(e){error(e.message)}
}
function validateEditor(){if(!liveAdmin||student)throw Error("Chỉ ADMIN được sửa.");if(!editContext)throw Error("Chưa chọn câu");const text=$("editText").value.trim();return {text,q:checkDraft(text,editContext.original)}}
$("closeEditor").onclick=()=>$("latexEditor").close();
$("checkEdit").onclick=()=>{try{let {q}=validateEditor();$("editStatus").textContent="Cấu trúc hợp lệ · "+labelType(q.kind)+(q.gradable?" · Đáp án: "+C.answer(q):"")+" · Chưa kiểm chứng nội dung hoặc biên dịch TeX."+ (q.issues.length?" "+q.issues.join(" · "):"")}catch(e){$("editStatus").textContent=e.message}};
$("copyEdit").onclick=async()=>{try{let {text}=validateEditor();await navigator.clipboard.writeText(text);$("editStatus").textContent="Đã sao chép câu. Dán thay đúng khối trên GitHub."}catch(e){$("editText").focus();$("editText").select();$("editStatus").textContent=e.message+" · Có thể sao chép thủ công bằng Ctrl+C."}};
$("downloadEdit").onclick=()=>{try{
 let {text}=validateEditor(),{f,data,original}=editContext,output=data.raw.slice(0,original.sourceStart)+text+data.raw.slice(original.sourceEnd);
 let parsed=C.parse(output);if(parsed.length!==data.rows.length||parsed.some((q,i)=>i!==Number(original.id)-1&&q.raw!==data.rows[i].raw))throw Error("Bản sửa làm thay đổi câu khác; không xuất tệp.");
 let url=URL.createObjectURL(new Blob([output],{type:"text/plain;charset=utf-8"})),a=el("a",undefined,document.body);a.href=url;a.download=f.name;a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 $("editStatus").textContent="Đã tạo bản nháp toàn tệp. Chỉ thay câu đã chọn; chưa ghi lên GitHub."
 }catch(e){$("editStatus").textContent=e.message}};

function editorPayload(){if(!liveAdmin||student||!editContext)throw Error("Chỉ ADMIN được sửa");return {file_id:editContext.f.id,question_id:editContext.original.id,original:editContext.original.raw}}
async function loadDraftHistory(){try{let r=await liveApi("/api/admin/editor/history",editorPayload()),select=$("draftHistory");select.replaceChildren(new Option("Chọn bản đã lưu",""));for(let v of r.versions)select.add(new Option("#"+v.id+" · "+new Date(v.created).toLocaleString("vi-VN"),String(v.id)));$("restoreDraft").disabled=!r.versions.length}catch(e){$("editStatus").textContent=e.message}}
$("saveDraft").onclick=async()=>{try{let {text}=validateEditor();let r=await liveApi("/api/admin/editor/save",{...editorPayload(),draft:text});await loadDraftHistory();$("editStatus").textContent="Đã lưu bản nháp #"+r.id+" vào SQLite. Chưa commit GitHub."}catch(e){$("editStatus").textContent=e.message}};
$("restoreDraft").onclick=async()=>{try{let v=Number($("draftHistory").value);if(!v)return;if(!confirm("Khôi phục bản đã chọn vào trình sửa? Bản nháp chưa lưu sẽ bị thay thế."))return;let r=await liveApi("/api/admin/editor/restore",{...editorPayload(),version:v});$("editText").value=r.draft;await loadDraftHistory();$("editStatus").textContent="Đã khôi phục vào bản nháp mới #"+r.id+". Chưa thay đổi học liệu đã xuất bản."}catch(e){$("editStatus").textContent=e.message}};
$("editLatex").onclick=()=>editQuestion(queue[pos]);

$("treeSearch").oninput=treeRender;
(async()=>{try{await detectLive();let r=await fetch("bank-manifest.json");if(!r.ok)throw Error("Không tải được danh mục ngân hàng.");manifest=await r.json();for(const f of [...(manifest.archive||[]),...manifest.files])files.set(f.id,f);$("bankCount").textContent=manifest.files.length+" tệp LaTeX · "+Object.keys(manifest.images).length+" ảnh nguồn";treeRender();$("loadStatus").textContent="Chọn tệp đề để xem các câu. Có thể tìm tên bài ở ô bên trái.";if(await shared(new URLSearchParams(location.search)))return;}catch(e){error(e.message);$("loadStatus").textContent=e.message}})();