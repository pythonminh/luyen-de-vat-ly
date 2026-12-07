"use strict";
let key=location.hash.slice(1)||sessionStorage.getItem("adminKey")||"";if(location.hash){sessionStorage.setItem("adminKey",key);history.replaceState(null,"",location.pathname)}
let catalog=[];const keys=["subject","grade","chapter","lesson","dang"],labels=["Môn","Khối","Chương","Bài","Dạng"],kinds=["TN","DS","TLN"],levels=["NB","TH","VD","VDC","Chưa xác định"];
function msg(s){$("status").textContent=s}
function filters(){return Object.fromEntries(keys.map(k=>[k,$(k).value]))}
function pool(skip=keys.length){return catalog.filter(q=>keys.slice(0,skip).every(k=>!$(k).value||q[k]===$(k).value))}
function refill(from=0){for(let i=from;i<keys.length;i++){let s=$(keys[i]),old=s.value;s.replaceChildren(new Option("Tất cả",""));for(let v of [...new Set(pool(i).map(q=>q[keys[i]]))].sort())s.add(new Option(v,v));if([...s.options].some(o=>o.value===old))s.value=old}let p=pool();$("bankstat").textContent=catalog.length+" câu tổng cộng · "+p.filter(q=>q.valid).length+" câu chấm được trong phạm vi chọn";for(let kind of kinds)for(let lv of levels){let count=p.filter(q=>q.valid&&q.kind===kind&&q.level===lv).length;$("cap"+kind+lv).textContent=" / "+count}}
async function refresh(){catalog=await api("/api/admin/catalog",undefined,key);refill()}
keys.forEach((k,i)=>{let l=node("label",labels[i],$("filters"));let s=node("select",undefined,l);s.id=k;s.onchange=()=>refill(i+1)});
for(let kind of kinds)for(let lv of levels){let l=node("label",kind+" "+lv,$("matrix"));let c=node("span","",l);c.id="cap"+kind+lv;let n=node("input",undefined,l);n.id=kind+lv;n.type="number";n.min=0;n.value=0}
$("import").onclick=async()=>{try{$("import").disabled=true;msg("Đang nhập và biên dịch...");let r=await api("/api/admin/import",{path:$("path").value,tikz:$("tikz").checked},key);msg("Đã đọc "+r.questions+" câu; cảnh báo "+r.issues+"; TikZ lỗi "+r.tikz_failed);await refresh()}catch(e){msg(e.message)}finally{$("import").disabled=false}};
$("create").onclick=async()=>{try{let matrix={};for(let k of kinds)for(let l of levels)matrix[k+":"+l]=Number($(k+l).value);let r=await api("/api/admin/exam",{title:$("title").value,duration:Number($("duration").value),filters:filters(),matrix},key);$("examcode").textContent="Mã đề: "+r.code+" · "+r.count+" câu"}catch(e){msg(e.message)}};
$("results").onclick=async()=>{try{let rows=await api("/api/admin/results",undefined,key);$("rows").replaceChildren();for(let r of rows){let tr=node("tr",undefined,$("rows"));for(let k of ["code","name","class_name","score"])node("td",String(r[k]),tr)}}catch(e){msg(e.message)}};
$("csv").onclick=async()=>{let r=await fetch("/api/admin/results.csv",{headers:{"X-Admin-Key":key}});if(!r.ok){msg("Không xuất được");return}let url=URL.createObjectURL(await r.blob());let a=document.createElement("a");a.href=url;a.download="results.csv";a.click();URL.revokeObjectURL(url)};
$("backup").onclick=async()=>{try{let r=await api("/api/admin/backup",{},key);msg("Đã sao lưu: "+r.file)}catch(e){msg(e.message)}};
$("ai").onclick=async()=>{try{$("aiout").textContent="Đang xử lý...";let r=await api("/api/admin/gemini",{key:$("key").value,model:$("model").value,prompt:$("prompt").value},key);$("aiout").textContent=r.answer}catch(e){$("aiout").textContent=e.message}};
refresh().catch(e=>msg(e.message));
