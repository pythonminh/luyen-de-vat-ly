"use strict";
const $=id=>document.getElementById(id);
let catalog=[], pool=[], quiz=[], pos=0, answers={}, checked={}, deadline=0, lastMode="matrix";
const keys=["subject","grade","chapter","lesson"], names=["Môn","Khối","Chương","Bài"];
const kinds=["TN","DS","TLN"], levels=["NB","TH","VD","VDC"];
const normalizeLevel=x=>({"N":"NB","H":"TH","V":"VD","C":"VDC"}[x]||x||"");
function el(tag,text,parent){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(parent)parent.append(n);return n}
function matches(skip=4){return catalog.filter(c=>keys.slice(0,skip).every(k=>!$(k).value||c[k]===$(k).value))}
function refill(from=0){for(let i=from;i<keys.length;i++){let s=$(keys[i]),old=s.value;s.replaceChildren(new Option("Tất cả",""));for(let v of [...new Set(matches(i).map(x=>x[keys[i]]))].sort())s.add(new Option(v,v));if([...s.options].some(o=>o.value===old))s.value=old}
let t=$("type"),old=t.value;t.replaceChildren(new Option("Tất cả",""));for(let v of [...new Set(matches().flatMap(x=>x.types))].sort())t.add(new Option(v,v));if([...t.options].some(o=>o.value===old))t.value=old;$("status").textContent=matches().reduce((a,b)=>a+b.count,0)+" câu trong phạm vi chọn";}
function shuffle(a){a=[...a];for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
async function load(){let rows=await Promise.all(matches().map(async c=>{let r=await fetch("lessons/"+c.id+".json");if(!r.ok)throw Error("Không tải được bài "+c.lesson);return (await r.json()).map(q=>({...q,lessonId:c.id}))}));return rows.flat().filter(q=>(!$("type").value||q.dang===$("type").value)&&(!$("level").value||normalizeLevel(q.level)===$("level").value))}
async function start(mode){try{$("status").textContent="Đang đọc ngân hàng…";let available=await load();let chosen=[];if(mode==="all")chosen=shuffle(available);else{for(let kind of kinds)for(let lv of levels){let n=Number($(kind+lv).value);if(!Number.isInteger(n)||n<0)throw Error("Số câu không hợp lệ");let candidates=available.filter(q=>q.gradable&&q.kind===kind&&normalizeLevel(q.level)===lv);if(n>candidates.length)throw Error(kind+" "+lv+": chỉ có "+candidates.length+" câu hợp lệ, yêu cầu "+n);chosen.push(...shuffle(candidates).slice(0,n))}}if(!chosen.length)throw Error("Chưa có câu phù hợp");pool=available;quiz=chosen;pos=0;answers={};checked={};lastMode=mode;deadline=Date.now()+Math.max(1,Number($("minutes").value)||45)*60000;$("status").textContent="Đã tạo "+quiz.length+" câu";show()}catch(e){$("status").textContent=e.message}}
function typeset(){if(window.MathJax?.typesetPromise)window.MathJax.typesetPromise([$("question"),$("feedback")]).catch(()=>{})}
function radio(parent,name,value,label,selected,change){let l=el("label",undefined,parent);let input=el("input",undefined,l);input.type="radio";input.name=name;input.value=value;input.checked=selected;input.onchange=change;el("span",label,l);return l}
function show(){if(!quiz.length)return;$("sharebox").hidden=true;let q=quiz[pos],a=answers[q.id],box=$("question");box.replaceChildren();$("feedback").replaceChildren();$("progress").textContent="Câu "+(pos+1)+"/"+quiz.length+" · "+q.kind+" · "+normalizeLevel(q.level);let title=el("div",undefined,box);title.innerHTML=q.text;
if(q.kind==="TN")q.options.forEach((o,i)=>{let l=radio(box,"tn",i,"ABCD"[i]+". ",a===i,()=>{answers[q.id]=i;delete checked[q.id]});l.className="option";let t=el("span",undefined,l);t.innerHTML=o.text});
else if(q.kind==="DS")q.options.forEach((o,i)=>{let d=el("div",undefined,box);d.innerHTML="<b>"+"abcd"[i]+")</b> "+o.text;let r=el("div",undefined,box);r.className="tf";for(let v of [true,false])radio(r,"ds"+i,v,v?"Đúng":"Sai",a?.[i]===v,()=>{(answers[q.id]??={})[i]=v;delete checked[q.id]})});
else{let inp=el("input",undefined,box);inp.placeholder=q.kind==="TLN"?"Nhập đáp án":"Nhập bài giải để tự đối chiếu";inp.value=a||"";inp.oninput=()=>{answers[q.id]=inp.value;delete checked[q.id]}}
$("nav").replaceChildren();quiz.forEach((x,i)=>{let b=el("button",String(i+1),$("nav"));if(i===pos)b.className="active";b.onclick=()=>{pos=i;show()}});typeset()}
function numeric(s){let t=String(s??"").trim().replace(",",".");return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)?Number(t):null}
function score(q){let a=answers[q.id];if(!q.gradable)return null;if(q.kind==="TN")return Number.isInteger(a)&&!!q.options[a]?.correct?1:0;if(q.kind==="DS"){let n=q.options.filter((o,i)=>a?.[i]===o.correct).length;return [0,.1,.25,.5,1][n]}let x=numeric(a),y=numeric(q.answer);return x!==null&&y!==null?Number(Math.abs(x-y)<1e-9):Number(!!String(a??"").trim()&&String(a).trim()===q.answer.trim())}
function answerText(q){if(q.kind==="TN")return q.options.map((o,i)=>o.correct?"ABCD"[i]:"").filter(Boolean).join(", ");if(q.kind==="DS")return q.options.map(o=>o.correct?"Đ":"S").join(" – ");return q.answer}
function finish(){if(!quiz.length)return;deadline=0;let s=quiz.map(score),n=s.filter(x=>x!==null).length,points=s.reduce((a,b)=>a+(b??0),0),result={time:new Date().toISOString(),questions:quiz.length,gradable:n,score:n?Math.round(points/n*1000)/100:null};$("feedback").textContent="Kết quả luyện tập (thang 10, các câu trọng số bằng nhau): "+(result.score??"Chưa có câu chấm được")+" · "+n+" câu chấm tự động.";try{let h=JSON.parse(localStorage.getItem("classroomHistory")||"[]");h.push(result);localStorage.setItem("classroomHistory",JSON.stringify(h.slice(-100)))}catch{}}
$("start").onclick=()=>start("matrix");$("all").onclick=()=>start("all");$("variant").onclick=()=>{if(!quiz.length)return;if(confirm("Đổi sang bộ câu khác cùng ma trận? Không thay số tùy tiện trong câu gốc."))start(lastMode)};$("prev").onclick=()=>{if(pos>0){pos--;show()}};$("next").onclick=()=>{if(pos<quiz.length-1){pos++;show()}};$("check").onclick=()=>{if(!quiz.length)return;let q=quiz[pos],s=score(q);checked[q.id]=true;$("feedback").textContent=s===null?"Câu cần tự đối chiếu hoặc giáo viên duyệt":s===1?"Chính xác!":s===0?"Chưa đúng":"Đúng một phần ("+s+")"};$("solution").onclick=()=>{if(!quiz.length)return;let q=quiz[pos];$("feedback").replaceChildren();el("strong",q.gradable?"Đáp án: "+answerText(q):"Tự đối chiếu",$("feedback"));let d=el("div",undefined,$("feedback"));d.innerHTML=q.solution||"Chưa có lời giải trong nguồn.";typeset()};$("finish").onclick=finish;$("present").onclick=()=>document.body.classList.toggle("presentation");

function questionLink(q){
  if(!q?.lessonId||!q?.id)throw Error("Chưa chọn câu hỏi.");
  const u=new URL(location.href);u.search="";u.hash="";u.searchParams.set("lesson",q.lessonId);u.searchParams.set("q",q.id);return u.href;
}
$("share").onclick=()=>{try{const link=questionLink(quiz[pos]);$("shareurl").value=link;$("openlink").href=link;$("sharebox").hidden=false;$("sharestatus").textContent="Gửi link này để học sinh mở đúng câu đang chiếu."}catch(e){$("status").textContent=e.message}};
$("copylink").onclick=async()=>{const field=$("shareurl");try{await navigator.clipboard.writeText(field.value);$("sharestatus").textContent="Đã sao chép link."}catch{field.focus();field.select();$("sharestatus").textContent="Nhấn Ctrl+C hoặc giữ để sao chép link."}};
$("fullscreen").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{$("status").textContent="Dùng F11 để trình chiếu toàn màn hình."}};
async function openShared(){
  const p=new URLSearchParams(location.search),lesson=p.get("lesson"),id=p.get("q");if(!lesson&&!id)return;
  document.body.classList.add("shared");deadline=0;
  if(!lesson||!id||!catalog.some(c=>c.id===lesson))throw Error("Link bài tập không hợp lệ hoặc đã thay đổi.");
  const r=await fetch("lessons/"+encodeURIComponent(lesson)+".json");if(!r.ok)throw Error("Không tải được câu hỏi.");
  const q=(await r.json()).find(x=>x.id===id);if(!q)throw Error("Câu hỏi không còn trong học liệu.");
  quiz=[{...q,lessonId:lesson}];pos=0;answers={};checked={};show();
}
setInterval(()=>{if(!deadline){$("clock").textContent="";return}let s=Math.max(0,Math.ceil((deadline-Date.now())/1000));$("clock").textContent=Math.floor(s/60)+":"+String(s%60).padStart(2,"0");if(!s)finish()},1000);
keys.forEach((k,i)=>{let l=el("label",names[i],$("filters"));let s=el("select",undefined,l);s.id=k;s.onchange=()=>refill(i+1)});for(let lv of levels){let row=el("div",undefined,$("matrix"));row.className="matrix";for(let kind of kinds){let l=el("label",kind+" "+lv,row);let n=el("input",undefined,l);n.id=kind+lv;n.type="number";n.min=0;n.value=0}}
$("TNNB").value=6;$("TNTH").value=6;$("TNVD").value=6;$("DSNB").value=2;$("DSTH").value=2;$("TLNTH").value=3;$("TLNVD").value=3;
fetch("catalog.json").then(r=>{if(!r.ok)throw Error("Chưa tạo ngân hàng");return r.json()}).then(async x=>{catalog=x;refill();await openShared()}).catch(e=>{$("status").textContent=e.message;$("feedback").textContent=e.message});
