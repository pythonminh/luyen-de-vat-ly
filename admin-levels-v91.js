(function adminLevels(){
"use strict";
const L=["NB","TH","VD","VDC"],limit=30;
const $l=id=>document.getElementById("lv"+id),allowed=()=>canEdit()&&!student&&!isSharedRoute();
const normRaw=s=>String(s).replace(/\r\n/g,"\n");
// Compare only indentation on otherwise empty lines; preserve actual LaTeX.
const sourceKey=s=>normRaw(s).replace(/^[ \t]+$/gm,"");
function resolveLevelSource(blocks,original){
 if(!Array.isArray(blocks))throw Error("Worker không trả danh sách câu nguồn.");
 const matches=blocks.filter(b=>typeof b.raw==="string"&&sourceKey(b.raw)===sourceKey(original));
 if(matches.length!==1)throw Error(matches.length?"Câu nguồn trùng; cần kiểm tra thủ công.":"Nội dung câu nguồn đã đổi; làm mới ngân hàng trước khi duyệt lại.");
 return matches[0].raw;
}
function draftLevel(raw,level){
 if(!L.includes(level))throw Error("Mức không hợp lệ.");
 const m=[...raw.matchAll(/(^|[^\\])(?:\\\\)*%[ \t]*Mức:[ \t]*(NB|TH|VDC|VD)\b/gi)];
 if(m.length>1)throw Error("Nhiều nhãn mức độ.");
 if(m.length){const at=m[0].index+m[0][0].length-m[0][2].length;return raw.slice(0,at)+level+raw.slice(at+m[0][2].length)}
 const h=/^\\begin\s*\{(?:ex|bt)\}/.exec(raw);if(!h)throw Error("Không tìm thấy khối câu.");
 return h[0]+"% Mức: "+level+"\n"+raw.slice(h[0].length);
}
function parseResult(items,data){
 if(typeof data==="string")data=JSON.parse(data.trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,""));
 if(!Array.isArray(data)||data.length!==items.length)throw Error("AI trả thiếu/thừa câu.");
 const ids=new Set(items.map(x=>x.id)),seen=new Set();
 for(const x of data){if(!x||!ids.has(x.id)||seen.has(x.id)||![...L,"REVIEW"].includes(x.level)||typeof x.reason!=="string"||!x.reason.trim())throw Error("AI trả sai ID/mức độ.");seen.add(x.id)}
 return new Map(data.map(x=>[x.id,x]));
}
function scopeFiles(scope,a,list){
 if(scope==="all")return list.filter(f=>role(f)==="Bài tập");
 if(!a)throw Error("Chọn bài học hoặc chương trước.");
 return list.filter(f=>role(f)==="Bài tập"&&(scope==="lesson"?lessonKey(f)===lessonKey(a):f.subject===a.subject&&f.grade===a.grade&&f.chapter===a.chapter));
}
const button=el("button","✨ AI gán mức độ",undefined);button.id="levelAdminOpen";button.type="button";button.className="primary";$("loadStatus").after(button);
const d=document.createElement("dialog");d.id="levelAdminDialog";document.body.append(d);
d.innerHTML=`<div class="lv-controls"><h2>✨ AI phân loại mức độ · ADMIN V98</h2><button id="lvClose" type="button">✕ Đóng</button></div>
<div class="lv-controls"><label>Phạm vi <select id="lvScope"><option value="single">Một câu (chọn đúng 1)</option><option value="selected" selected>Các câu đã tích chọn</option><option value="filtered">Tất cả câu đang lọc</option><option value="lesson">Toàn bộ bài học</option><option value="chapter">Toàn bộ chương</option><option value="all">Toàn bộ ngân hàng đề</option></select></label><label><input id="lvMissing" type="checkbox" checked> Chỉ câu chưa có mức</label><label><input id="lvPreserve" type="checkbox" checked> Giữ mức cũ/đã duyệt</label></div>
<div class="lv-controls"><button id="lvPickAll" type="button" class="primary">☑ Chọn tất cả câu đang lọc</button><button id="lvPickNone" type="button">Bỏ chọn câu nguồn</button><span id="lvSourceCount"></span></div><div class="lv-controls"><label>AI <select id="lvMode"><option value="worker">Gemini máy chủ (Worker V91)</option><option value="direct">Gemini trực tiếp (API key ADMIN)</option></select></label><button id="lvUseWorker" type="button" aria-pressed="true">Dùng AI máy chủ</button><button id="lvUseDirect" type="button" aria-pressed="false">Dùng Gemini API key</button><button id="lvKeys" type="button">🔑 Cấu hình Gemini</button><button id="lvHealth" type="button">Kiểm tra Worker</button><span id="lvHealthText" role="status"></span></div>
<div id="lvVault" hidden><iframe id="lvFrame" title="Gemini phân loại" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe></div>
<p class="lv-note">AI chỉ đề xuất. ★ NB · ★★ TH · ★★★ VD · ★★★★ VDC; câu thiếu hình/dữ kiện cần giáo viên xem. Nhãn cũ được coi là đã duyệt. Chỉ khi bỏ cả hai ô bảo toàn mới cho phép sửa nhãn cũ. Không sửa đề, đáp án, TikZ hoặc lời giải.</p>
<div class="lv-controls"><label>Số câu/lượt <select id="lvBatch"><option>1</option><option selected>2</option><option>5</option><option>10</option><option>20</option></select></label><button id="lvStart" class="primary" type="button">AI phân loại</button><button id="lvStop" type="button" disabled>⏹ Hủy lượt AI</button><button id="lvResume" type="button" disabled>Tiếp tục</button><button id="lvRetry" type="button" disabled>Thử lại câu lỗi</button></div>
<progress id="lvProgress" max="1" value="0"></progress><span id="lvElapsed" aria-live="off"></span><p id="lvStatus" role="status" aria-live="polite">Chọn phạm vi và bấm AI phân loại. Chưa lưu GitHub.</p>
<div class="lv-controls"><button id="lvAll" type="button">☑ Chọn tất cả kết quả hợp lệ</button><button id="lvNone" type="button">Bỏ duyệt tất cả</button><button id="lvPrev" type="button">‹ Trước</button><span id="lvPage"></span><button id="lvNext" type="button">Sau ›</button></div>
<div class="lv-table"><table><thead><tr><th><label><input id="lvCheckAll" type="checkbox"> Tất cả</label></th><th>Câu / tệp</th><th>Mức cũ</th><th>AI / chỉnh tay</th><th>Lý do / trạng thái</th></tr></thead><tbody id="lvRows"></tbody></table></div>
<div class="lv-controls"><button id="lvSave" class="primary" type="button" disabled>💾 Lưu các câu đã duyệt vào GitHub</button><button id="lvRefresh" type="button">Làm mới ngân hàng</button></div><p class="lv-note" id="lvSaveNote">Chưa có thay đổi. Mỗi tệp lưu theo lô trên Worker V91; link đề cũ được bảo toàn.</p>`;
let list=[],seenQuestions=new Set(),scan=[],scanIndex=0,scope="selected",policy={missing:true,preserve:true},busy=false,stopped=false,page=0,single=null,skip=0,scanErrors=[],gen=0,health=null,framePending=null,seq=0,aiController=null,aiStart=0,saving=false,starting=false,autoApprove=false,frameReady=false,geminiConfigured=false;
const say=t=>{$l("Status").textContent=t};
function access(){if(!allowed()||gen!==adminGeneration)throw Error("Phiên ADMIN đã thay đổi hoặc hết hạn.")}
function eligible(x){return x.state==="ready"&&L.includes(x.level)&&x.level!==x.old}
function show(){
 const done=list.filter(x=>["ready","review","saved","sync"].includes(x.state)).length,approved=list.filter(x=>x.approved&&eligible(x)).length,ready=list.filter(eligible).length;
 $l("Progress").max=Math.max(1,list.length);$l("Progress").value=done;$l("Progress").title=`Đã xử lý ${done}/${list.length} · ${list.filter(x=>x.state==="error").length} lỗi`;
 $l("Start").disabled=busy||starting;$l("Stop").disabled=!busy||saving;$l("Resume").disabled=busy||!(scanIndex<scan.length||list.some(x=>x.state==="pending"));$l("Retry").disabled=busy||!list.some(x=>x.state==="error");$l("Save").disabled=busy||!approved;
 for(const id of ["Scope","Missing","Preserve","Mode","Batch","PickAll","PickNone","UseWorker","UseDirect","Keys"])$l(id).disabled=busy||starting;$l("UseWorker").setAttribute("aria-pressed",String($l("Mode").value==="worker"));$l("UseDirect").setAttribute("aria-pressed",String($l("Mode").value==="direct"));$l("UseWorker").classList.toggle("primary",$l("Mode").value==="worker");$l("UseDirect").classList.toggle("primary",$l("Mode").value==="direct");$l("All").disabled=saving;$l("None").disabled=saving;$l("CheckAll").disabled=saving;$l("CheckAll").checked=autoApprove||(ready>0&&approved===ready);$l("CheckAll").indeterminate=!autoApprove&&approved>0&&approved<ready;$l("SourceCount").textContent=`Nguồn: ${rows.filter(q=>picked.has(key(q))).length} đã chọn / ${filtered.length} đang lọc`;
 const max=Math.max(1,Math.ceil(list.length/limit));page=Math.min(page,max-1);$l("Page").textContent=`Trang ${page+1}/${max} · ${list.length} câu · duyệt ${approved} · bỏ qua ${skip}`;$l("Prev").disabled=page===0;$l("Next").disabled=page>=max-1;
 const host=$l("Rows");host.replaceChildren();
 for(const x of list.slice(page*limit,(page+1)*limit)){
  const tr=el("tr",undefined,host),cell=()=>el("td",undefined,tr);
  const check=el("input",undefined,cell());check.type="checkbox";check.checked=x.approved;check.disabled=saving||!eligible(x);check.onchange=()=>{x.approved=check.checked;if(!check.checked)autoApprove=false;show()};
  const idcell=cell();el("strong",x.q.sourceId||"Câu "+x.q.id,idcell);el("div",x.f.name+" · "+displayLesson(x.f),idcell).title=x.f.path;
  const details=el("details",undefined,idcell);el("summary","Xem đề, hình mã TikZ và lời giải",details);const preview=el("div",undefined,details);preview.className="lv-preview";let rendered=false;details.ontoggle=()=>{if(!details.open||rendered)return;rendered=true;render(x.q.text,preview,x.f);addQuestionFigure(x.q,preview);for(let i=0;i<x.q.options.length;i++){const o=x.q.options[i];const line=el("div",undefined,preview);el("strong",(x.q.kind==="DS"?"abcd"[i]:"ABCD"[i])+". "+(o.correct?"✓ ":""),line);render(o.text,line,x.f)}if(x.q.answer)el("p","Đáp án: "+x.q.answer,preview);if(x.q.solution){el("strong","Lời giải",preview);render(x.q.solution,preview,x.f)}typeset([preview])};
  const oldCell=cell();if(x.old)lhmDifficultyBadge(x.old,oldCell);else el("span","—",oldCell);
  const levelCell=cell();const select=el("select",undefined,levelCell);select.className="lhmDifficultySelect";select.setAttribute("aria-label","Chọn mức độ câu "+(x.q.sourceId||x.q.id));select.add(new Option("Chờ / cần duyệt",""));for(const l of L)select.add(new Option(lhmDifficultyText(l),l));select.value=x.level||"";select.disabled=saving||["saved","sync","running"].includes(x.state);select.onchange=()=>{x.level=select.value;x.approved=false;if(L.includes(x.level)){x.state="ready";x.reason="Giáo viên chỉnh tay";x.approved=autoApprove}else{x.state="review";x.reason="Cần xem lại"}show()};
  if(L.includes(x.level)){const rating=lhmDifficultyBadge(x.level,levelCell);rating.classList.add("lhmDifficultyPreview")}
  const reason=cell();el("div",x.reason||({pending:"Chờ AI",running:"Đang xử lý",ready:"Đề xuất",review:"Cần xem lại",error:"Lỗi",saved:"Đã lưu và đồng bộ",sync:"Đã lưu main; chưa đồng bộ"}[x.state]||x.state),reason);if(x.state==="saved"||x.state==="sync"){const a=el("a","Commit GitHub",reason);a.href="https://github.com/pythonminh/luyen-de-vat-ly/commit/"+x.commit;a.target="_blank";a.rel="noopener"}
 }
}
function append(q,f){
 if(!q?.raw||!f||!f.path?.startsWith("ngan-hang/")||q.variant!==undefined)return;
 const k=f.path+"\u001f"+q.id;if(seenQuestions.has(k))return;seenQuestions.add(k);
 if(q.level&&(policy.missing||policy.preserve)){skip++;return}
 const external=/\\includegraphics\b/.test(q.raw),oversize=JSON.stringify({id:"1000000",raw:q.raw}).length>43000;
 list.push({id:String(list.length+1),q,f,old:q.level||"",level:"",reason:external?"Có ảnh ngoài LaTeX; cần giáo viên xem hình trước khi gán.":oversize?"Câu vượt giới hạn AI; gán thủ công.":"",state:external||oversize?"review":"pending",approved:false});
}
async function inspectHealth(){
 try{const r=await fetch(latexWorker+"/health",{cache:"no-store",signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error("HTTP "+r.status);health=await r.json();$l("HealthText").textContent=health.levelClassification?"Worker V"+health.version+" · "+(health.aiReady?"Đã cấu hình AI (chưa thử sinh nội dung)":"Thiếu cấu hình AI"):"Worker V"+health.version+" · chưa có API phân loại V91; dùng Gemini trực tiếp.";return health}catch(e){health=null;$l("HealthText").textContent="Không kiểm tra được Worker: "+e.message;return null}
}
function configFrame(){if(!allowed()||busy||starting)return;$l("Mode").value="direct";ensureGeminiFrame();show();say("Chọn API key, tải danh sách model và chọn model Gemini.")}
function ensureGeminiFrame(){
 $l("Vault").hidden=false;
 if(!$l("Frame").getAttribute("src")){frameReady=false;geminiConfigured=false;$l("Frame").src="gemini-levels-v91.html?v=98-vault"}
}
function selectMode(mode){
 if(!allowed()||busy||starting)return;
 $l("Mode").value=mode;
 if(mode==="direct"){ensureGeminiFrame();say(geminiConfigured?"Gemini trực tiếp đã cấu hình. Có thể phân loại.":"Nhập/chọn key và tải model Gemini trước khi phân loại.")}
 else{$l("Vault").hidden=true;say("Đã chọn AI máy chủ. Có thể kiểm tra Worker.")}
 show();
}
function requireDirectConfig(){
 if($l("Mode").value!=="direct"||frameReady&&geminiConfigured)return true;
 ensureGeminiFrame();say("Gemini trực tiếp chưa sẵn sàng: thêm/chọn key, tải model và chọn model rồi bấm AI phân loại hoặc Tiếp tục.");return false;
}
function direct(items){return new Promise((resolve,reject)=>{
 const f=$l("Frame");if(!frameReady||!geminiConfigured){ensureGeminiFrame();reject(Error("Nhập Gemini API key, tải và chọn model rồi thử lại."));return}
 if(framePending){reject(Error("Gemini đang bận."));return}
 const id=++seq,timer=setTimeout(()=>{if(framePending?.id===id){framePending=null;f.contentWindow?.postMessage({type:"cancel",id},"*");reject(Error("Gemini quá thời gian chờ."))}},55000);
 framePending={id,timer,resolve,reject};f.contentWindow?.postMessage({type:"generate",id,payload:{mode:"ai-levels",original:JSON.stringify(items),targetKind:"GIU",instruction:""}},"*");
})}
window.addEventListener("message",e=>{
 if(e.source!==$l("Frame").contentWindow||e.origin!=="null"||!e.data||!allowed()||gen!==adminGeneration)return;
 if(e.data.type==="ready"){frameReady=true;return}
 if(e.data.type==="config"){geminiConfigured=e.data.configured===true;frameReady=true;return}
 if(!framePending||e.data.id!==framePending.id||e.data.type!=="result")return;
 const p=framePending;framePending=null;clearTimeout(p.timer);if(!allowed()||gen!==adminGeneration)p.reject(Error("Phiên ADMIN hết hạn."));else if(e.data.ok)p.resolve(e.data.draft);else p.reject(Error(String(e.data.error||"Gemini lỗi").slice(0,300)));
});
async function workerClassify(items){
 access();const controller=new AbortController();aiController=controller;const timer=setTimeout(()=>controller.abort("timeout"),55000);
 try{const r=await fetch(latexWorker+"/api/editor/classify-levels",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+editorAdminSecret},body:JSON.stringify({items}),signal:controller.signal});const j=await r.json();if(!r.ok)throw Error("HTTP "+r.status+": "+(j.error||"Gemini lỗi"));return j.results}catch(e){if(controller.signal.aborted)throw Error(stopped?"Đã hủy lượt AI":"Gemini chưa trả lời sau 55 giây; thử lại với nhóm nhỏ hoặc model Flash.");throw e}finally{clearTimeout(timer);if(aiController===controller)aiController=null}
}
function cancelAI(){if(saving)return;stopped=true;aiController?.abort("cancel");if(framePending){const p=framePending;framePending=null;clearTimeout(p.timer);$l("Frame").contentWindow?.postMessage({type:"cancel",id:p.id},"*");p.reject(Error("Đã hủy lượt AI"))}say("Đã yêu cầu hủy. Giữ nguyên các kết quả đã có.")}
setInterval(()=>{$l("Elapsed").textContent=aiStart?`Đang chờ Gemini: ${Math.floor((Date.now()-aiStart)/1000)} giây / tối đa 55 giây`:""},1000);
function retryableAI(e){return /\bHTTP\s+(502|503|504)\b/i.test(String(e?.message||e))}
async function classifyWithRetry(items){
 for(let attempt=0;attempt<3;attempt++){
  access();if(stopped)throw Error("Đã hủy lượt AI");
  aiStart=Date.now();
  try{
   if($l("Mode").value==="direct")return await direct(items);
   if(!health?.levelClassification||!health?.aiReady)throw Error("Worker chưa hỗ trợ AI V91 hoặc thiếu key; chọn Gemini trực tiếp.");
   return await workerClassify(items);
  }catch(e){
   if(stopped||!retryableAI(e)||attempt===2)throw e;
   aiStart=0;$l("Elapsed").textContent="";
   const delay=attempt===0?3000:7000;
   say(`Gemini tạm quá tải · thử lại ${attempt+1}/2 sau ${delay/1000} giây · giữ nguyên kết quả đã có.`);
   for(let elapsed=0;elapsed<delay;elapsed+=250){if(stopped)throw Error("Đã hủy lượt AI");await new Promise(resolve=>setTimeout(resolve,250))}
  }
 }
}
async function process(){
 if(busy||starting||!allowed()||!requireDirectConfig())return;busy=true;stopped=false;show();
 try{
  access();
  while(scanIndex<scan.length&&!stopped){
   const chunk=scan.slice(scanIndex,scanIndex+6);const result=await Promise.allSettled(chunk.map(getFile));access();
   result.forEach((r,i)=>{if(r.status==="fulfilled")r.value.rows.forEach(q=>append(q,chunk[i]));else scanErrors.push(chunk[i].path)});
   scanIndex+=chunk.length;say(`Đọc nguồn ${scanIndex}/${scan.length} tệp · ${list.length} câu · ${scanErrors.length} tệp lỗi`);show();
  }
  while(!stopped){
   access();const todo=list.filter(x=>x.state==="pending");if(!todo.length)break;
   const batch=[];let size=0;
   for(const x of todo){const cost=JSON.stringify({id:x.id,raw:x.q.raw}).length+1;if(batch.length>=Math.max(1,Math.min(20,Number($l("Batch").value)||2))||size+cost>44000)break;batch.push(x);size+=cost}
   if(!batch.length)throw Error("Không tạo được lô AI.");
   batch.forEach(x=>x.state="running");aiStart=Date.now();show();say(`Đang phân loại ${batch.length} câu · ${list.filter(x=>x.state==="pending").length} câu còn chờ`);
   const items=batch.map(x=>({id:x.id,raw:x.q.raw}));
   try{
    const result=await classifyWithRetry(items);
    access();const map=parseResult(items,result);
    for(const x of batch){const a=map.get(x.id);x.level=L.includes(a.level)?a.level:"";x.reason=a.reason.slice(0,300);x.state=x.level?"ready":"review";x.approved=autoApprove&&eligible(x)}
   }catch(e){const cancelled=stopped;for(const x of batch){x.state=cancelled?"pending":"error";x.reason=cancelled?"Đã hủy, có thể tiếp tục":e.message;x.approved=false}stopped=true;say(cancelled?"Đã hủy lượt AI. Kết quả trước đó vẫn còn.":retryableAI(e)?"Gemini vẫn quá tải sau 2 lần tự thử lại. Giữ nguyên câu chờ và kết quả đã có. Đổi model Flash/Flash-Lite khả dụng hoặc bấm Thử lại câu lỗi.":"Dừng tại lô lỗi: "+e.message+" · Kiểm tra cấu hình hoặc chọn model khác rồi bấm Thử lại.")}finally{aiStart=0;$l("Elapsed").textContent=""}
   show();
  }
  if(!stopped)say(`Hoàn tất xem trước · ${list.length} câu · ${skip} đã bảo toàn · ${scanErrors.length} tệp không đọc được. Chọn duyệt rồi lưu.`);
  else if(!list.some(x=>x.state==="error"))say("Đã dừng an toàn. Có thể tiếp tục hoặc duyệt kết quả đã có.");
 }catch(e){say(e.message);for(const x of list)if(x.state==="running"){x.state="error";x.reason=e.message}}
 finally{busy=false;show()}
}
async function start(){
 if(busy||starting||!allowed()||!requireDirectConfig())return;if(list.some(x=>x.state!=="saved"&&x.state!=="sync")&&!confirm("Bỏ bản nháp phân loại hiện tại và tạo lượt mới?"))return;
 gen=adminGeneration;scope=$l("Scope").value;policy={missing:$l("Missing").checked,preserve:$l("Preserve").checked};
 list=[];seenQuestions.clear();scan=[];scanIndex=0;scanErrors=[];skip=0;page=0;autoApprove=false;starting=true;show();
 try{
  if(!manifest?.files)throw Error("Ngân hàng chưa tải xong.");
  if(["single","selected","filtered"].includes(scope)){
   const sel=scope==="filtered"?filtered.slice():scope==="single"&&single?[single]:rows.filter(q=>picked.has(key(q)));
   if(scope==="single"&&sel.length!==1)throw Error("Hãy tích đúng 1 câu hoặc bấm AI mức độ tại câu.");
   if(!sel.length)throw Error("Chưa chọn câu hỏi.");
   sel.forEach(q=>append(q,files.get(q.fileId)));
  }else{scan=scopeFiles(scope,active,manifest.files)}
  if(!list.length&&!scan.length){say("Không có câu phù hợp; "+skip+" câu có mức được bảo toàn.");show();return}
  if($l("Mode").value==="worker"){await inspectHealth();if(!health?.levelClassification||!health.aiReady){$l("Mode").value="direct";say("Worker chưa có AI V91. Nhập key Gemini trực tiếp và bấm Tiếp tục.");ensureGeminiFrame();show();return}}
  $l("Vault").hidden=true;starting=false;await process();
 }catch(e){say(e.message)}finally{starting=false;show()}
}
function legacySafe(x,source){
 if(manifest?.questionFigures?.[key(x.q)]||manifest?.solutionFigures?.[key(x.q)])throw Error("Câu có hình xuất bản riêng; cần Worker V91 để giữ hình.");
 const matches=source.blocks.filter(b=>normRaw(b.raw)===normRaw(x.q.raw));if(matches.length!==1)throw Error("Nguồn đã đổi hoặc trùng.");
 const old=matches[0].raw,draft=draftLevel(old,x.level);
 const a=C.parse(old)[0],b=C.parse(draft)[0];
 if(!a||!b||!a.solution.trim()||(!a.gradable&&a.kind!=="TL")||a.text!==b.text||a.answer!==b.answer||a.solution!==b.solution||JSON.stringify(a.options)!==JSON.stringify(b.options))throw Error("Cần Worker V91 cho câu thiếu lời giải/đáp án hoặc không an toàn.");
 return {old,draft};
}
async function save(){
 if(busy||!allowed())return;const approved=list.filter(x=>x.approved&&eligible(x));if(!approved.length)return;
 if(!confirm(`Lưu mức độ cho ${approved.length} câu đã duyệt vào main và đồng bộ Pages? Không thay đề hay đáp án.`))return;
 busy=true;saving=true;stopped=false;show();const groups=new Map();for(const x of approved){if(!groups.has(x.f.path))groups.set(x.f.path,[]);groups.get(x.f.path).push(x)}
 let saved=0,unsynced=0,fail=0;
 const mark=(x,r)=>{if(!/^[a-f0-9]{40}$/i.test(r.mainCommit||""))throw Error("Chưa nhận commit GitHub; kiểm tra nguồn trước khi thử lại.");x.state=r.published?"saved":"sync";x.commit=r.mainCommit;x.reason=r.published?"Đã lưu main + Pages":"Đã lưu main, chưa đồng bộ: "+(r.publishError||"");x.approved=false;saved++;if(!r.published)unsynced++};
 try{
  access();await inspectHealth();access();
  if(!health?.ready)throw Error("Worker lưu GitHub chưa sẵn sàng.");
  if(!health.levelClassification){
   say("Worker cũ: chỉ lưu từng câu hợp lệ, không có hình riêng; câu khác cần V91.");
   for(const x of approved){
    if(stopped)break;access();
    try{
     const source=await editorRequest("read",{path:x.f.path});access();
     const resp=await fetch("https://api.github.com/repos/pythonminh/luyen-de-vat-ly/git/blobs/"+encodeURIComponent(source.sha),{cache:"no-store",headers:{Accept:"application/vnd.github.raw+json"}});
     if(!resp.ok)throw Error("Không kiểm tra được nhãn trên main.");
     let raw=await resp.text();if(/^\s*\{/.test(raw)){try{const j=JSON.parse(raw);if(j.encoding==="base64")raw=new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\s/g,"")),c=>c.charCodeAt(0)))}catch{}}const matches=C.parse(normRaw(raw)).filter(q=>normRaw(q.raw)===normRaw(x.q.raw));
     if(matches.length!==1)throw Error("Nguồn đã đổi hoặc trùng.");
     if(matches[0].level&&(policy.missing||policy.preserve))throw Error("Nguồn đã có mức độ, giữ nguyên.");
     const {old,draft}=legacySafe(x,source);access();
     const r=await editorRequest("update",{path:x.f.path,sha:source.sha,original:old,draft,sync:true,mode:"solution",allowKindChange:false});mark(x,r);
    }catch(e){x.reason="Chưa lưu: "+e.message;fail++}
    show();$l("SaveNote").textContent=`Đã lưu ${saved} · chưa đồng bộ ${unsynced} · lỗi ${fail}`;
   }
  }else{
   for(const [path,items] of groups){
    for(let i=0;i<items.length&&!stopped;){
     access();const batch=[];let size=0;
     while(i<items.length&&batch.length<100){const x=items[i],n=x.q.raw.length;if(batch.length&&size+n>180000)break;batch.push(x);size+=n;i++}
     try{
      const source=await editorRequest("read",{path});access();
      const changes=[],valid=[],used=new Set();
      for(const x of batch){try{const original=resolveLevelSource(source.blocks,x.q.raw);if(used.has(original))throw Error("Câu nguồn đã được chọn trùng.");used.add(original);changes.push({original,level:x.level});valid.push(x)}catch(e){x.reason="Chưa lưu: "+e.message;fail++}}
      if(valid.length){try{const r=await editorRequest("save-levels",{path,sha:source.sha,changes,missing:policy.missing,preserve:policy.preserve});if(r.count!==valid.length)throw Error("Số câu ghi khác số duyệt; đọc lại nguồn.");valid.forEach(x=>mark(x,r))}catch(e){valid.forEach(x=>{x.reason="Chưa xác nhận lưu: "+e.message});fail+=valid.length}}
     }catch(e){batch.forEach(x=>{x.reason="Chưa xác nhận lưu: "+e.message});fail+=batch.length}
     show();$l("SaveNote").textContent=`Đã lưu ${saved} · chưa đồng bộ ${unsynced} · lỗi ${fail}`;
    }if(stopped)break;
   }
  }
  say(`Kết quả lưu: ${saved} câu ghi main, ${unsynced} chưa đồng bộ Pages, ${fail} lỗi. ${stopped?"Đã dừng.":""} Câu chưa ghi vẫn giữ bản duyệt.`);
 }catch(e){say(e.message)}
 finally{busy=false;saving=false;show()}
}
function open(q=null){
 if(!allowed()){if(!student)openAdminLogin();return}
 if(!busy&&gen!==adminGeneration){list=[];seenQuestions.clear();scan=[];scanIndex=0;skip=0;page=0;gen=adminGeneration;single=null;autoApprove=false;$l("Mode").value="worker";$l("Scope").value="selected";$l("Missing").checked=$l("Preserve").checked=true}
 if(q&&!busy){single=q;$l("Scope").value="single"}else if(!q&&!busy){single=null;$l("Scope").value="selected"}
 if(!d.open)d.showModal();show();inspectHealth();
}
button.onclick=()=>open();
$l("Scope").onchange=()=>{single=null};
$l("Start").onclick=start;$l("Stop").onclick=cancelAI;
$l("PickAll").onclick=()=>{if(!allowed()||busy)return;for(const q of filtered)picked.add(key(q));single=null;$l("Scope").value="filtered";filter();show();say("Đã chọn "+filtered.length+" câu theo bộ lọc. Bấm AI phân loại.")};
$l("PickNone").onclick=()=>{if(!allowed()||busy)return;picked.clear();single=null;$l("Scope").value="selected";filter();show()};
$l("Resume").onclick=process;$l("Retry").onclick=()=>{if(!requireDirectConfig())return;list.filter(x=>x.state==="error").forEach(x=>{x.state="pending";x.reason=""});process()};
$l("Keys").onclick=configFrame;$l("Health").onclick=inspectHealth;
$l("Mode").onchange=()=>selectMode($l("Mode").value);$l("UseWorker").onclick=()=>selectMode("worker");$l("UseDirect").onclick=()=>selectMode("direct");
$l("Prev").onclick=()=>{page--;show()};$l("Next").onclick=()=>{page++;show()};
function approveAll(value){if(saving||!allowed())return;autoApprove=value;list.forEach(x=>{x.approved=value&&eligible(x)});show()}
$l("All").onclick=()=>approveAll(true);$l("None").onclick=()=>approveAll(false);$l("CheckAll").onchange=()=>approveAll($l("CheckAll").checked);
$l("Save").onclick=save;$l("Refresh").onclick=()=>{if(!busy&&allowed())$("refreshEditedBank").click()};
$l("Close").onclick=()=>{if(busy){if(saving){say("Đang ghi GitHub; không hủy giữa lần ghi.");return}cancelAI();return}if(!starting)d.close()};
d.addEventListener("cancel",e=>{if(busy||starting){e.preventDefault();if(!saving&&!starting)cancelAI()}});
function addCardButtons(){
 if(!allowed())return;
 for(const card of $("questionList").querySelectorAll(".qcard")){
  const box=card.querySelector(".adminQuestionTools");if(!box||box.querySelector(".lv-single"))continue;
  const q=rows.find(q=>key(q)===card.dataset.questionKey);if(!q)continue;
  const host=box.querySelector(".qAdminToolbar")||box;const b=el("button","✨ AI mức độ",host);b.type="button";b.className="lv-single";b.onclick=()=>open(q);const aiMenu=host.querySelector(".qAdminAiMenu");if(aiMenu)host.insertBefore(b,aiMenu);
 }
}
new MutationObserver(addCardButtons).observe($("questionList"),{childList:true,subtree:true});
new MutationObserver(()=>{button.hidden=!allowed();addCardButtons();if(!allowed()&&d.open){stopped=true;d.close()}}).observe(document.body,{attributes:true,attributeFilter:["class"]});
button.hidden=!allowed();addCardButtons();
setInterval(()=>{if(gen&&(!allowed()||gen!==adminGeneration)){stopped=true;aiController?.abort("session");if(framePending){clearTimeout(framePending.timer);framePending.reject(Error("Đã hết phiên ADMIN."));framePending=null}$l("Frame").contentWindow?.postMessage({type:"clear"},"*");$l("Frame").removeAttribute("src");frameReady=false;geminiConfigured=false;$l("Vault").hidden=true;if(d.open)d.close();if(!busy){list=[];seenQuestions.clear();scan=[];scanIndex=0;gen=0;show()}}},3000);
})();
