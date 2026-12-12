"use strict";
(function(){
const C=BankCore,$=id=>document.getElementById(id),repo="pythonminh/luyen-de-vat-ly",api="https://api.github.com/repos/"+repo,rawBase="https://raw.githubusercontent.com/"+repo+"/main/";
let ctx=null,source="",blocks=[],selected=null,token="",busy=false,mainSaved=null;
const norm=s=>String(s??"").replace(/\r\n/g,"\n"), pathOK=p=>typeof p==="string"&&p.startsWith("ngan-hang/")&&p.endsWith(".tex")&&!p.split("/").some(x=>!x||x==="."||x===".."), encPath=p=>p.split("/").map(encodeURIComponent).join("/");
function splitBlocks(raw){
 // Scan actual opening/closing environments, excluding comments. A malformed open
 // block is discarded rather than allowed to absorb the next question.
 const masked=raw.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))+" ".repeat(m.length-m.indexOf("%")));
 const re=/\\(begin|end)\s*\{(ex|bt)\}/g;let m,open=null,out=[],bad=0;
 while((m=re.exec(masked))){
  if(m[1]==="begin"){if(open)bad++;open={start:m.index,env:m[2]};continue}
  if(!open||open.env!==m[2]){bad++;open=null;continue}
  const text=raw.slice(open.start,re.lastIndex),parsed=C.parse(text);if(parsed.length===1&&parsed[0].raw===text)out.push({...parsed[0],raw:text,start:open.start,end:re.lastIndex,line:raw.slice(0,open.start).split("\n").length});else bad++;open=null
 }
 if(open)bad++;return {blocks:out,bad}
}
function matching(list,original){const matches=list.filter(b=>norm(b.raw)===norm(original));return matches.length===1?matches[0]:null}
function label(b,i){return (i+1)+". Dòng "+b.line+" · "+b.kind+" · "+(b.sourceId?b.sourceId+" · ":"")+b.text.replace(/\s+/g," ").slice(0,130)}
function status(t){$("status").textContent=t}
function result(t){$("result").textContent=t}
function clearSecret(){token="";$("token").value=""}
window.addEventListener("pagehide",clearSecret);
function select(i){selected=blocks[i]||null;$("original").value=selected?.raw||"";$("draft").value=selected?.raw||"";$("location").textContent=selected?"Dòng "+selected.line+" · "+selected.kind+" · "+(selected.sourceId||"Không có ID nguồn"):"Chưa chọn câu";$("draft").disabled=!selected;$("validate").disabled=!selected;$("reset").disabled=!selected;$("useIncoming").disabled=!selected||norm(selected.raw)!==norm(ctx.original);$("confirm").checked=false;$("validation").textContent="";updateSave()}
function updateSave(){$("save").disabled=busy||!selected||!$("confirm").checked||!$("token").value.trim()||mainSaved!==null}
function showSource(raw){source=norm(raw);let r=splitBlocks(source);blocks=r.blocks;$("blocks").replaceChildren(new Option("Chọn câu đúng theo nội dung và dòng",""));blocks.forEach((b,i)=>$("blocks").add(new Option(label(b,i),String(i))));$("blocks").disabled=!blocks.length;const exact=matching(blocks,ctx.original);if(exact){const i=blocks.indexOf(exact);$("blocks").value=String(i);select(i);if(ctx.draft&&ctx.draft!==ctx.original){$("draft").value=ctx.draft;$("validation").textContent="Đã đưa bản nháp vào đúng khối nguồn; hãy kiểm tra trước khi lưu."}}else{select(-1);status("Bản đã xuất bản khác main hoặc chứa khối bị gộp. Chọn đúng từng câu từ nguồn main; bản nháp trước vẫn có ở phía trên.")}return r}
async function load(){if(busy)return;try{status("Đang đọc nguồn main...");const r=await fetch(rawBase+encPath(ctx.path),{cache:"no-store"});if(!r.ok)throw Error("Không đọc được main (HTTP "+r.status+")");const x=showSource(await r.text());if(matching(blocks,ctx.original))status("Đã đối chiếu đúng khối trên main. "+blocks.length+" câu; "+x.bad+" khối lỗi.");else status("Không tự khớp bản cũ. Nguồn main có "+blocks.length+" khối hợp lệ, "+x.bad+" khối lỗi. Hãy chọn câu theo nội dung/dòng.")}catch(e){status(e.message)}}

/* Normalize option labels without touching mathematical content or solution. */
function normalizeLatexOptions(raw){
 const source=String(raw??"").trim();
 const masked=source.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))+" ".repeat(m.length-m.indexOf("%")));
 const opens=[...masked.matchAll(/\\begin\s*\{(?:ex|bt)\}/g)],ends=[...masked.matchAll(/\\end\s*\{(?:ex|bt)\}/g)];
 if(opens.length!==1||ends.length!==1)throw Error("Chỉ chuẩn hóa một câu ex/bt đầy đủ.");
 const sol=C.command(masked,"loigiai"),head=sol?masked.slice(0,sol.start):masked;
 const commands=[...head.matchAll(/\\(?:choiceTF|choice|shortans)(?![A-Za-z])/g)];
 if(commands.length>1)throw Error("Một câu chỉ được có một lệnh đáp án.");
 if(!commands.length)return source;
 const name=commands[0][0].slice(1),cmd=C.command(head,name);
 if(name==="shortans")return source;
 let cursor=cmd.end,edits=[];
 for(let i=0;i<4;i++){
  const arg=C.group(head,cursor);if(!arg)throw Error("Cần đủ 4 phương án hoặc 4 ý.");
  cursor=arg.end;
  const t=source.slice(arg.start+1,arg.end-1);
  const prefix=/^(\s*)(\\True(?![A-Za-z])\s*)?([A-Da-d])\s*[.)]\s*/.exec(t);
  if(prefix&&prefix[3].toUpperCase()==="ABCD"[i]){
   const rest=t.slice(prefix[0].length),afterTrue=/^\\True(?![A-Za-z])\s*/.exec(rest);
   const newText=prefix[1]+(prefix[2]||afterTrue?"\\True ":"")+(afterTrue?rest.slice(afterTrue[0].length):rest);
   edits.push({start:arg.start+1,end:arg.end-1,value:newText})
  }
 }
 if(C.group(head,cursor))throw Error("Có hơn 4 phương án. Kiểm tra lại cấu trúc.");
 let out=source;for(const x of edits.reverse())out=out.slice(0,x.start)+x.value+out.slice(x.end);
 return out
}
function validateStrictQuestion(raw){
 const q=C.parse(raw)[0];if(!q)throw Error("Không đọc được câu hỏi.");
 if(q.kind==="TN"||q.kind==="DS"){
  for(let i=0;i<q.options.length;i++)if(/^[A-Da-d]\s*[.)]\s*/.test(q.options[i].text))throw Error("Còn nhãn A/B/C/D hoặc a/b/c/d viết tay. Bỏ nhãn trong phương án trước khi lưu.");
 }
 if(q.kind==="TLN"){const ans=String(q.answer||"").trim();if(!/^-?(?:\d+(?:,\d+)?|,\d+)$/.test(ans)||ans.length>4)throw Error("TLN cần đáp án số tối đa 4 ký tự, dấu phẩy thập phân, không đơn vị. Câu trả lời dạng tập hợp/chữ nên chuyển tự luận.");}
 return q
}

function check(){
 if(!selected)throw Error("Chọn câu trước.");let draft=$("draft").value.trim();if(ctx.mode&&!["solution","ai-solution"].includes(ctx.mode)){draft=normalizeLatexOptions(draft);validateStrictQuestion(draft);$("draft").value=draft}const r=splitBlocks(draft);if(r.bad||r.blocks.length!==1||r.blocks[0].raw.trim()!==draft)throw Error("Chỉ được nhập một khối ex hoặc bt đầy đủ, không chứa câu khác.");const q=r.blocks[0];if(q.kind!==selected.kind&&!ctx.allowKindChange)throw Error("Không đổi loại câu trong lần sửa này.");if(q.sourceId!==selected.sourceId)throw Error("Không thay ID nguồn của câu.");if(q.kind!=="TL"&&!q.gradable)throw Error("Cấu trúc đáp án không hợp lệ.");if(!q.solution.trim())throw Error("Thiếu lời giải.");if(q.issues.some(x=>/Thiếu|Nhiều lệnh|thiếu dấu/.test(x)))throw Error(q.issues.join(" · "));return {draft,q}
}
function splice(raw,target,draft){
 const current=splitBlocks(raw).blocks;const b=matching(current,target.raw);if(!b)throw Error("Câu đã thay đổi hoặc bị trùng trên main. Đọc lại nguồn, không ghi đè.");
 return raw.slice(0,b.start)+draft+raw.slice(b.end)
}
function b64decode(s){const bytes=Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0));return new TextDecoder("utf-8",{fatal:true}).decode(bytes)}
function b64encode(s){const b=new TextEncoder().encode(s);let t="";for(let i=0;i<b.length;i+=8192)t+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(t)}
async function gh(path,method="GET",body){
 if(!token)throw Error("Chưa có quyền ghi GitHub.");
 const r=await fetch(api+path,{method,cache:"no-store",headers:{Accept:"application/vnd.github+json",Authorization:"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28",...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 let j;try{j=await r.json()}catch{throw Error("GitHub phản hồi không hợp lệ.")}if(!r.ok)throw Error("GitHub HTTP "+r.status+": "+String(j.message||"Không thực hiện được").slice(0,200));return j
}
async function publish(raw,mainCommit){
 // Publish a new content-addressed snapshot, never replace or delete old file IDs.
 const head=await gh("/git/ref/heads/gh-pages"),parent=head.object.sha,commit=await gh("/git/commits/"+parent);
 const manifestFile=await gh("/contents/bank-manifest.json?ref="+encodeURIComponent(parent));
 if(manifestFile.encoding!=="base64")throw Error("Manifest quá lớn hoặc không đọc được.");
 const manifest=JSON.parse(b64decode(manifestFile.content));if(!Array.isArray(manifest.files))throw Error("Manifest không hợp lệ.");
 const entries=manifest.files.filter(f=>f.path===ctx.path);if(entries.length!==1)throw Error("Không tìm được một tệp đang công bố duy nhất.");
 const old=entries[0],sha=await gh("/git/blobs","POST",{content:b64encode(raw),encoding:"base64"}),newId=sha.sha.slice(0,16)+"-"+old.id.slice(-8);
 if(old.sha===sha.sha)return {unchanged:true};
 const archive=Array.isArray(manifest.archive)?manifest.archive:[];if(!archive.some(x=>x.id===old.id))archive.push(old);
 manifest.archive=archive.filter(x=>x.id!==newId);manifest.files=manifest.files.map(f=>f.id===old.id?{...f,id:newId,sha:sha.sha,size:new TextEncoder().encode(raw).length,sourceCommit:mainCommit}:f);
 // Retain existing cached figures only for unchanged, uniquely matching question blocks.
 // Changed questions render their own current LaTeX rather than stale images.
 const prior=await gh("/contents/bank-src/"+old.sha+".tex?ref="+encodeURIComponent(parent));
 if(prior.encoding==="base64"){
  const p=C.parse(norm(b64decode(prior.content))),n=C.parse(norm(raw));
  for(const q of n){const found=p.filter(x=>x.raw===q.raw);if(found.length!==1||n.filter(x=>x.raw===q.raw).length!==1)continue;for(const kind of ["questionFigures","solutionFigures"]){const map=manifest[kind];if(map&&map[old.id+":"+found[0].id])map[newId+":"+q.id]=map[old.id+":"+found[0].id]}}
 }
 const manifestBlob=await gh("/git/blobs","POST",{content:b64encode(JSON.stringify(manifest)),encoding:"base64"});
 const tree=await gh("/git/trees","POST",{base_tree:commit.tree.sha,tree:[{path:"bank-src/"+sha.sha+".tex",mode:"100644",type:"blob",sha:sha.sha},{path:"bank-manifest.json",mode:"100644",type:"blob",sha:manifestBlob.sha}]});
 const next=await gh("/git/commits","POST",{message:"Publish updated LaTeX question snapshot (preserve old links)",tree:tree.sha,parents:[parent]});
 // Non-force ref update rejects divergent concurrent publication.
 await gh("/git/refs/heads/gh-pages","PATCH",{sha:next.sha,force:false});return {sha:next.sha}
}
async function save(){
 if(busy||mainSaved)return;let checked;try{checked=check();if(!$("confirm").checked)throw Error("Xác nhận đã kiểm tra câu.");if(!/^github_pat_[A-Za-z0-9_]+$/.test($("token").value.trim()))throw Error("Dùng fine-grained token GitHub (github_pat_...).");if(norm(checked.draft)===norm(selected.raw))throw Error("Code chưa thay đổi.");if(!window.confirm("Ghi đúng một câu lên main"+($("sync").checked?" và đồng bộ ngân hàng học sinh":"")+"?"))return}catch(e){result(e.message);return}
 token=$("token").value.trim();$("token").value="";busy=true;updateSave();$("load").disabled=true;$("blocks").disabled=true;$("draft").disabled=true;
 try{
  result("Đang kiểm tra bản mới nhất trên main...");
  const p="/contents/"+encPath(ctx.path),latest=await gh(p+"?ref=main");if(latest.encoding!=="base64"||typeof latest.sha!=="string")throw Error("Tệp không đọc được qua GitHub.");
  const original=b64decode(latest.content),raw=norm(original),replacement=splice(raw,selected,checked.draft);
  const finalText=original.includes("\r\n")&&!original.replace(/\r\n/g,"").includes("\n")?replacement.replace(/\n/g,"\r\n"):replacement;
  const r=await gh(p,"PUT",{message:"Update LaTeX question from teacher editor",content:b64encode(finalText),sha:latest.sha,branch:"main"});mainSaved=r.commit.sha;
  $("commit").href=r.commit.html_url||"https://github.com/"+repo+"/commit/"+mainSaved;$("commit").hidden=false;result("Đã ghi main: "+mainSaved.slice(0,10)+".");
  let publishedOK=false;if($("sync").checked){try{const pub=await publish(finalText,mainSaved);publishedOK=true;result("Đã ghi main và "+(pub.unchanged?"bản học sinh đã trùng nguồn.":"đồng bộ ngân hàng gh-pages: "+pub.sha.slice(0,10)+". Link cũ giữ nguyên.")+" Tải lại trang để xem bản mới.")}catch(e){result("Đã ghi main: "+mainSaved.slice(0,10)+". Chưa đồng bộ gh-pages: "+e.message+". Không ghi lại main; cần đồng bộ ngân hàng riêng.")}}
  else result("Đã ghi main: "+mainSaved.slice(0,10)+". Bản học sinh chưa cập nhật vì chưa chọn đồng bộ.");
  try{const s=JSON.parse(sessionStorage.getItem("lhm-bank-return-v70")||"null");if(s){let h=2166136261,t=String(checked.draft).replace(/\r\n/g,"\n").trim();for(let i=0;i<t.length;i++)h=Math.imul(h^t.charCodeAt(i),16777619);s.saved={path:ctx.path,fp:(h>>>0).toString(16)+":"+t.length,commit:mainSaved,published:publishedOK};s.at=Date.now();sessionStorage.setItem("lhm-bank-return-v70",JSON.stringify(s))}}catch{}sessionStorage.removeItem("lhm-code-draft-v1");$("backAfterSave").hidden=false;if($("autoReturn").checked&&publishedOK)location.assign("./?v=75-ai-save&resume=1");
 }catch(e){result("Chưa ghi được: "+e.message+" Hãy đọc lại nguồn nếu có xung đột.")}finally{clearSecret();busy=false;$("load").disabled=!!mainSaved;$("blocks").disabled=!!mainSaved;$("draft").disabled=!!mainSaved;updateSave()}
}
try{ctx=JSON.parse(sessionStorage.getItem("lhm-code-draft-v1")||"null");if(!ctx||!pathOK(ctx.path)||typeof ctx.original!=="string"||typeof ctx.draft!=="string")throw Error("Chưa có bản nháp. Mở câu hỏi từ ngân hàng, bấm Cập nhật code.");$("path").textContent=ctx.path;$("incoming").textContent=ctx.draft;
 $("load").onclick=load;$("blocks").onchange=()=>select($("blocks").value===""?-1:Number($("blocks").value));$("draft").oninput=()=>{$("confirm").checked=false;$("validation").textContent="";updateSave()};$("confirm").onchange=updateSave;$("token").oninput=updateSave;$("validate").onclick=()=>{try{let {q}=check();$("validation").textContent="Cấu trúc hợp lệ. "+(q.gradable?"Đáp án: "+C.answer(q):"Tự luận")+" · Chưa biên dịch TeX."}catch(e){$("validation").textContent=e.message}};$("reset").onclick=()=>select(blocks.indexOf(selected));$("useIncoming").onclick=()=>{if(selected&&norm(selected.raw)===norm(ctx.original)){$("draft").value=ctx.draft;$("confirm").checked=false;updateSave()}};$("save").onclick=save;load().then(()=>{if(ctx.quick&&selected){try{check();$("validation").textContent="Đã kiểm tra cấu trúc bản nháp; xác nhận nội dung và nhập token để lưu.";document.getElementById("save").scrollIntoView({block:"center"})}catch(e){$("validation").textContent=e.message}}});
}catch(e){status(e.message);$("load").disabled=true}
})();