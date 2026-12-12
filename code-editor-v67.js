"use strict";
(function(){
const C=BankCore,$=id=>document.getElementById(id),repo="pythonminh/luyen-de-vat-ly",worker="https://lhm-latex-editor.lienminh102.workers.dev",rawBase="https://raw.githubusercontent.com/"+repo+"/main/";
let ctx=null,source="",blocks=[],selected=null,busy=false,mainSaved=null;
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
function clearSecret(){$("workerAdmin").value=""}
window.addEventListener("pagehide",clearSecret);
function select(i){selected=blocks[i]||null;$("original").value=selected?.raw||"";$("draft").value=selected?.raw||"";$("location").textContent=selected?"Dòng "+selected.line+" · "+selected.kind+" · "+(selected.sourceId||"Không có ID nguồn"):"Chưa chọn câu";$("draft").disabled=!selected;$("validate").disabled=!selected;$("reset").disabled=!selected;$("useIncoming").disabled=!selected||norm(selected.raw)!==norm(ctx.original);$("confirm").checked=false;$("validation").textContent="";updateSave()}
function updateSave(){$("save").disabled=busy||!selected||!$("confirm").checked||$("workerAdmin").value.length<24||mainSaved!==null}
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
async function request(route,data,secret){
 if(secret.length<24||/^github_pat_|^gh[pousr]_/.test(secret))throw Error("Dùng mã ADMIN đăng nhập, không dùng GitHub token.");
 const r=await fetch(worker+"/api/editor/"+route,{method:"POST",cache:"no-store",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret},body:JSON.stringify(data)});
 let j;try{j=await r.json()}catch{throw Error("Worker phản hồi không hợp lệ.");}
 if(!r.ok)throw Error("HTTP "+r.status+": "+(j.error||"Không thực hiện được."));
 return j
}
async function save(){
 if(busy||mainSaved)return;
 let checked,secret=$("workerAdmin").value;
 try{checked=check();if(!$("confirm").checked)throw Error("Xác nhận đã kiểm tra câu.");if(secret.length<24||/^github_pat_|^gh[pousr]_/.test(secret))throw Error("Nhập mã ADMIN (không phải GitHub token).");if(norm(checked.draft)===norm(selected.raw))throw Error("Code chưa thay đổi; không cần ghi lại.");if(!window.confirm("Ghi đúng một câu lên main"+($("sync").checked?" và đồng bộ ngân hàng học sinh":"")+"?"))return}catch(e){result(e.message);return}
 busy=true;updateSave();$("load").disabled=true;$("blocks").disabled=true;$("draft").disabled=true;
 try{
  result("Đang xác thực ADMIN và kiểm tra nguồn mới nhất qua Worker...");
  const fresh=await request("read",{path:ctx.path},secret);
  if(!fresh.sha||!Array.isArray(fresh.blocks))throw Error("Worker trả nguồn không hợp lệ.");
  const match=matching(fresh.blocks,selected.raw);if(!match)throw Error("Câu đã thay đổi hoặc bị trùng trên main. Không ghi đè.");
  const mode=["solution","ai-solution","question","replace","ai-structure"].includes(ctx.mode)?ctx.mode:"question";
  result("Đang lưu qua Cloudflare...");
  const r=await request("update",{path:ctx.path,sha:fresh.sha,original:match.raw,draft:checked.draft,sync:$("sync").checked,mode,allowKindChange:ctx.allowKindChange===true&&["replace","ai-structure"].includes(mode)},secret);
  if(!/^[a-f0-9]{40}$/i.test(r.mainCommit||""))throw Error("Chưa nhận được mã commit; kiểm tra nguồn trước khi thử lại.");
  mainSaved=r.mainCommit;const publishedOK=r.published===true;
  $("commit").href="https://github.com/"+repo+"/commit/"+mainSaved;$("commit").hidden=false;
  result("Đã ghi main: "+mainSaved.slice(0,10)+(publishedOK?". Đã đồng bộ gh-pages. Link cũ giữ nguyên.":". Chưa đồng bộ gh-pages: "+(r.publishError||"chưa chọn đồng bộ")+". Không ghi lại main."));
  try{const st=JSON.parse(sessionStorage.getItem("lhm-bank-return-v70")||"null");if(st){let h=2166136261,t=norm(checked.draft).trim();for(let i=0;i<t.length;i++)h=Math.imul(h^t.charCodeAt(i),16777619);st.saved={path:ctx.path,fp:(h>>>0).toString(16)+":"+t.length,commit:mainSaved,published:publishedOK,pagesCommit:r.pagesCommit||null};st.at=Date.now();sessionStorage.setItem("lhm-bank-return-v70",JSON.stringify(st))}}catch{}
  sessionStorage.removeItem("lhm-code-draft-v1");$("backAfterSave").hidden=false;if($("autoReturn").checked&&publishedOK)location.assign("./?v=78-worker-editor&resume=1");
 }catch(e){result("Chưa xác nhận lưu: "+e.message+" Bản nháp vẫn còn. Nếu HTTP 403, kiểm tra mã ADMIN của Worker LaTeX. Không nhập token.")}finally{secret="";clearSecret();busy=false;$("load").disabled=!!mainSaved;$("blocks").disabled=!!mainSaved;$("draft").disabled=!!mainSaved;updateSave()}
}
try{ctx=JSON.parse(sessionStorage.getItem("lhm-code-draft-v1")||"null");if(!ctx||!pathOK(ctx.path)||typeof ctx.original!=="string"||typeof ctx.draft!=="string")throw Error("Chưa có bản nháp. Mở câu hỏi từ ngân hàng, bấm Cập nhật code.");$("path").textContent=ctx.path;$("incoming").textContent=ctx.draft;
 $("load").onclick=load;$("blocks").onchange=()=>select($("blocks").value===""?-1:Number($("blocks").value));$("draft").oninput=()=>{$("confirm").checked=false;$("validation").textContent="";updateSave()};$("confirm").onchange=updateSave;$("workerAdmin").oninput=updateSave;$("validate").onclick=()=>{try{let {q}=check();$("validation").textContent="Cấu trúc hợp lệ. "+(q.gradable?"Đáp án: "+C.answer(q):"Tự luận")+" · Chưa biên dịch TeX."}catch(e){$("validation").textContent=e.message}};$("reset").onclick=()=>select(blocks.indexOf(selected));$("useIncoming").onclick=()=>{if(selected&&norm(selected.raw)===norm(ctx.original)){$("draft").value=ctx.draft;$("confirm").checked=false;updateSave()}};$("save").onclick=save;load().then(()=>{if(ctx.quick&&selected){try{check();$("validation").textContent="Đã kiểm tra cấu trúc bản nháp; xác nhận nội dung và nhập mã ADMIN để lưu qua Worker.";document.getElementById("save").scrollIntoView({block:"center"})}catch(e){$("validation").textContent=e.message}}});
}catch(e){status(e.message);$("load").disabled=true}
})();