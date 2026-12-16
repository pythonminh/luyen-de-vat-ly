"use strict";
(()=>{
const $=id=>document.getElementById(id),I=WordImport,C=BankCore,types={TN:"I · Trắc nghiệm",DS:"II · Đúng/Sai",TLN:"III · Trả lời ngắn",TL:"IV · Tự luận"};
let data=null,rows=[],source="",warnings=[],texMode=false,active=-1,urls=[],busy=false;
function el(tag,txt,p){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(p)p.append(e);return e}
function status(t){$("status").textContent=t}
function download(name,blob){const u=URL.createObjectURL(blob),a=el("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
function clear(){for(const u of urls)URL.revokeObjectURL(u);urls=[];data=null;rows=[];source="";warnings=[];texMode=false;active=-1;$("source").value="";$("preview").replaceChildren();$("editor").replaceChildren();$("checkSource").checked=false;}
function check(){
 const invalid=texMode?C.parse($("source").value).filter(q=>q.kind!=="TL"&&!q.gradable).length:rows.filter(q=>I.validate(q)).length;
 const counts={TN:0,DS:0,TLN:0,TL:0};for(const q of texMode?C.parse($("source").value):rows)counts[q.kind]=(counts[q.kind]||0)+1;
 $("counts").replaceChildren();for(const k of Object.keys(types)){const x=el("div",undefined,$("counts"));el("strong",String(counts[k]),x);el("span",types[k],x)}
 const total=Object.values(counts).reduce((a,b)=>a+b,0);
 const issues=texMode?[]:rows.flatMap((q,i)=>I.validate(q)?["Câu "+(i+1)+": "+I.validate(q)]:[]);
 $("issues").replaceChildren();for(const t of [...warnings,...issues])el("li",t,$("issues"));
 $("reviewWrap").hidden=texMode||!data||!warnings.length;const ok=total>0&&total<=500&&!invalid&&(texMode||!warnings.length||$("checkSource").checked);
 $("exportTex").disabled=!ok||!!data?.images.size;$("exportZip").disabled=!ok;$("summary").textContent=total+" câu · "+invalid+" câu cần sửa"+(data?" · "+data.mathCount+" công thức Word · "+data.images.size+" hình":"");
 if(!texMode)$("source").value=I.serialize(rows);
}
function renderText(t,p){const text=String(t);let i=0;const re=/\\includegraphics(?:\[[^\]]*\])?\{([^{}]*)\}/g;for(const m of text.matchAll(re)){el("span",text.slice(i,m.index),p);const b=data?.images.get(m[1]);if(b&&/\.(png|jpe?g|gif|webp|bmp)$/i.test(m[1])){const img=el("img",undefined,p),url=URL.createObjectURL(new Blob([b]));urls.push(url);img.src=url;img.alt=m[1]}else el("span","[Hình: "+m[1]+" – kiểm tra nguồn]",p);i=m.index+m[0].length}el("span",text.slice(i),p)}
function preview(){for(const u of urls)URL.revokeObjectURL(u);urls=[];const p=$("preview");p.replaceChildren();let list=texMode?C.parse($("source").value):rows;let order=["TN","DS","TLN","TL"];for(const k of order){const a=list.map((q,i)=>({q,i})).filter(x=>x.q.kind===k);if(!a.length)continue;el("h3","PHẦN "+types[k],p);a.forEach(({q,i},n)=>{let d=el("section",undefined,p);d.className="question";let title=el("button","Câu "+(n+1)+(texMode?"":" · Chỉnh sửa"),d);title.className="qtitle";title.disabled=texMode;title.onclick=()=>edit(i);renderText(texMode?q.text:q.stem,d);for(const [j,o] of (q.options||[]).entries()){const line=el("div",undefined,d);line.className="option";el("b",(q.kind==="DS"?"abcd":"ABCD")[j]+". ",line);renderText(o.text,line)}
 let answer=texMode?C.answer(q):q.kind==="DS"?q.ds.map(v=>v===null?"?":v?"Đ":"S").join(" – "):q.answer;el("p","Đáp án: "+(answer||"Chưa xác nhận"),d).className="answer";
 if(q.solution){let sol=el("div",undefined,d);sol.className="solution";el("b","Lời giải",sol);renderText(q.solution,sol)}
 })}window.MathJax?.typesetPromise?.([p]).catch(()=>{});}
function edit(i){active=i;const q=rows[i],p=$("editor");p.replaceChildren();if(!q)return;el("h3","Chỉnh câu "+(i+1),p);const label=(t)=>el("label",t,p);
 let k=el("select",undefined,label("Loại câu"));for(const id of Object.keys(types)){let o=el("option",types[id],k);o.value=id}k.value=q.kind;k.onchange=()=>{q.kind=k.value;if(q.kind==="TN"||q.kind==="DS"){q.options=Array.from({length:4},(_,j)=>({label:(q.kind==="TN"?"ABCD":"abcd")[j],text:q.options[j]?.text||""}));q.answer="";q.ds=[null,null,null,null]}edit(i);check();preview()};
 const area=(title,val,cb)=>{let t=el("textarea",undefined,label(title));t.value=val;t.rows=3;t.oninput=()=>{cb(t.value);check()};return t};
 area("Đề bài (LaTeX)",q.stem,v=>q.stem=v);
 if(q.kind==="TN"||q.kind==="DS"){if(q.options.length!==4){let fix=el("button","Chuẩn hóa thành 4 phương án",p);fix.onclick=()=>{if(q.options.length>4){status("Có hơn 4 phương án, cần sửa nguồn trước để không mất nội dung.");return}q.options=Array.from({length:4},(_,j)=>({label:(q.kind==="TN"?"ABCD":"abcd")[j],text:q.options[j]?.text||""}));q.ds=[null,null,null,null];edit(i);check()}}
 q.options.forEach((o,j)=>area((q.kind==="TN"?"ABCD":"abcd")[j]+")",o.text,v=>o.text=v));
 if(q.kind==="TN"){const a=el("select",undefined,label("Đáp án đúng"));for(const v of ["","A","B","C","D"]){const o=el("option",v||"Chưa xác nhận",a);o.value=v}a.value=q.answer;a.onchange=()=>{q.answer=a.value;check();preview()}}
 else for(let j=0;j<4;j++){const a=el("select",undefined,label("Ý "+"abcd"[j]));for(const [v,t] of [["","Chưa xác nhận"],["true","Đúng"],["false","Sai"]]){const o=el("option",t,a);o.value=v}a.value=typeof q.ds[j]==="boolean"?String(q.ds[j]):"";a.onchange=()=>{q.ds[j]=a.value===""?null:a.value==="true";check();preview()}}
 }else if(q.kind==="TLN"){const a=el("input",undefined,label("Đáp án ghi phiếu"));a.value=q.answer;a.oninput=()=>{q.answer=a.value;check()}}
 area("Lời giải (LaTeX)",q.solution,v=>q.solution=v);let b=el("button","Cập nhật xem trước",p);b.onclick=()=>{check();preview()};p.scrollIntoView({block:"nearest"});
}
async function load(file){if(!file||busy)return;busy=true;clear();status("Đang đọc "+file.name+"…");try{
 if(/\.docx$/i.test(file.name)){data=await I.readWord(file);const r=I.parse(data.lines,data.tokens,false);rows=r.rows;warnings=[...new Set([...data.warnings,...r.warnings])];$("original").textContent=data.lines.map(l=>I.decode(l.text,data.tokens)).join("\n");status("Đã đọc "+file.name+". Kiểm tra từng đáp án và nội dung nguồn.")}
 else if(/\.tex$/i.test(file.name)){if(file.size>2e6)throw Error("Tệp TeX tối đa 2 MB.");texMode=true;$("source").value=await file.text();$("original").textContent=$("source").value;status("Đã mở LaTeX. Chỉnh trực tiếp mã và bấm Xem trước.");}
 else throw Error("Chỉ hỗ trợ .docx hoặc .tex; hãy lưu Word .doc thành .docx.");
 $("source").readOnly=!texMode;check();preview();if(!texMode&&rows.length)edit(0);
 }catch(e){status(e.message);check()}finally{busy=false}}
$("file").onchange=e=>{load(e.target.files[0]);e.target.value=""};
$("drop").ondragover=e=>{e.preventDefault();$("drop").classList.add("drag")};$("drop").ondragleave=()=>$("drop").classList.remove("drag");$("drop").ondrop=e=>{e.preventDefault();$("drop").classList.remove("drag");load(e.dataTransfer.files[0])};
$("fromText").onclick=()=>{if(busy)return;const t=$("paste").value;if(!t.trim())return;clear();const r=I.parse(t.split(/\r?\n/).map(text=>({text,marks:[]})));rows=r.rows;warnings=r.warnings;data={images:new Map(),mathCount:0,lines:[],tokens:[]};$("original").textContent=t;$("source").readOnly=true;status("Đã đọc văn bản. Cần nhập đáp án thủ công nếu nguồn không ghi đáp án.");check();preview();if(rows.length)edit(0)};
$("fromTex").onclick=()=>{if(busy)return;const t=$("paste").value;if(!t.trim())return;clear();texMode=true;$("source").readOnly=false;$("source").value=t;$("original").textContent=t;check();preview();status("Đã mở mã LaTeX.")};
$("refresh").onclick=()=>{check();preview()};$("checkSource").onchange=check;$("source").oninput=()=>{if(texMode)check()};
$("exportTex").onclick=()=>{check();if(!$("exportTex").disabled)download("de.tex",new Blob([$("source").value],{type:"text/plain;charset=utf-8"}))};
$("exportZip").onclick=()=>{check();if($("exportZip").disabled)return;const entries=[["de.tex",$("source").value],["DOI-CHIEU.txt",$("original").textContent],["GHI-CHU.txt","Kiểm tra nội dung, hình và đáp án trước khi đưa lên ngân hàng.\n"+warnings.join("\n")]];if(data?.original)entries.push(["word-goc.docx",data.original]);if(data?.images)entries.push(...data.images);download("de-chuan-hoa.zip",I.zipStore(entries))};
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("source").value);status("Đã sao chép LaTeX. Đây là bản nháp cho đến khi xác nhận đủ đáp án.")}catch{$("source").focus();$("source").select()}};
check();
})();