"use strict";
const $=id=>document.getElementById(id), C=BankCore;
let bankLessonAll=false,bankRestoreLimit=0;let manifest,active=null,rows=[],filtered=[],picked=new Set(),queue=[],pos=0,answers={},shown=false,student=false,loadSeq=0;let checkedState={},revealedMode="",fontScale=1,examMode=false,submitted=false,examToken="";let reviewMode="exam",duration=45,startedAt=0,deadline=0,finishedAt=0,studentInfo={name:"",cls:""},examTitle="Bài luyện tập",reportData=null,clockTimer=null;
let examLock=null,violations=[],pendingViolation=false;
const cache=new Map(),files=new Map();
function el(tag,txt,parent){let n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(parent)parent.append(n);return n}
function error(s){$("error").textContent=s||""}
function typeset(nodes){if(window.MathJax?.typesetPromise)window.MathJax.typesetPromise(nodes).catch(()=>{});else if(window.MathJax?.startup?.promise)window.MathJax.startup.promise.then(()=>window.MathJax.typesetPromise(nodes)).catch(()=>{})}
function readImage(f,name){if(!f)return null;if(f.images&&Object.prototype.hasOwnProperty.call(f.images,name)&&/^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/.test(f.images[name]))return f.images[name];let p=name.trim().replace(/^"(.*)"$/,"$1").replace(/\\/g,"/");let base=f.path.split("/");base.pop();let resolve=(parts)=>{let a=[];for(let v of parts){if(v==="..")a.pop();else if(v&&v!==".")a.push(v)}return a.join("/")};let candidates=[p,resolve([...base,...p.split("/")])];for(let n of [...candidates])if(!/\.[a-z]+$/i.test(n))candidates.push(n+".png",n+".jpg",n+".jpeg");for(let x of candidates)if(manifest.images[x])return manifest.images[x];return null}
// Compile actual source using browser TeX/WASM. Existing images are explicitly fallbacks.
const TIKZ_CDN="https://cdn.jsdelivr.net/npm/@rod2ik/tikzjax@1.6.0/dist/";
let tikzEnginePromise=null;
function loadTikzEngine(){
 if(tikzEnginePromise)return tikzEnginePromise;
 tikzEnginePromise=new Promise((resolve,reject)=>{
  window.TikzJaxOptions={...(window.TikzJaxOptions||{}),assetBaseUrl:TIKZ_CDN,workerMode:"blob",renderTimeout:30000,maxRetries:0,tex:{tikzLibraries:["arrows.meta","calc","positioning","angles","quotes","patterns","intersections","decorations.pathmorphing","decorations.markings","shapes.geometric","backgrounds"]}};
  const css=document.createElement("link");css.rel="stylesheet";css.href=TIKZ_CDN+"fonts.min.css";document.head.append(css);
  const js=document.createElement("script");js.src=TIKZ_CDN+"tikzjax.min.js";js.async=true;
  let timer=setTimeout(()=>{js.remove();reject(Error("Quá thời gian tải bộ biên dịch TikZ."))},20000);
  js.onload=()=>{clearTimeout(timer);resolve()};js.onerror=()=>{clearTimeout(timer);js.remove();reject(Error("Không tải được bộ biên dịch TikZ."))};document.head.append(js);
 }).catch(e=>{tikzEnginePromise=null;throw e});return tikzEnginePromise;
}
function tikzSourceOptions(source){
 const packages={};
 if(/\\(?:tkzTab|tkzTabInit)/.test(source))packages["tkz-tab"]="";
 if(/\\(?:tkzDef|tkzDraw|tkzLabel|tkzMark|tkzInter)/.test(source))packages["tkz-euclide"]="";
 if(/\\begin\s*\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis)\}|\\addplot/.test(source))packages.pgfplots="";
 if(/\\begin\s*\{circuitikz\}/.test(source))packages.circuitikz="";
 if(/\\(?:dfrac|text|binom|overset|underset)\b/.test(source))packages.amsmath="";
 return packages;
}
function createTikzFigure(source,root,url,env){
 const box=el("div",undefined,root);box.className="tikzLiveFigure";box.dataset.tikzState="pending";
 if(typeof url==="string"&&/^bank-tikz\/[A-Za-z0-9_-]+\.(?:svg|png)$/.test(url)){
  const im=el("img",undefined,box);im.className="diagram";im.alt="Hình TikZ đã xuất bản";im.src=url;box.dataset.tikzState="ready";
  im.onerror=()=>{const replacement=createTikzFigure(source,undefined,null,env);box.replaceWith(replacement)};
  return box;
 }

 const status=el("div","TikZ · Chờ biên dịch mã gốc",box);status.className="tikzStatus";status.setAttribute("role","status");
 let fallback=null;
 if(typeof url==="string"&&/^bank-tikz\/[A-Za-z0-9_-]+\.(?:svg|png)$/.test(url)){fallback=el("img",undefined,box);fallback.className="diagram tikzFallback";fallback.src=url;fallback.alt="Hình dự phòng đã xuất bản";fallback.onerror=()=>{fallback.hidden=true}}
 const host=el("div",undefined,box);host.className="tikzCompiledHost";
 const retry=el("button","Biên dịch lại",box);retry.className="tikzRetry";retry.hidden=true;
 let generation=0,timer=null;
 function fail(message){clearTimeout(timer);box.dataset.tikzState="failed";host.replaceChildren();status.textContent=message+(fallback&&!fallback.hidden?" Đang dùng hình dự phòng.":"");retry.hidden=false}
 async function run(){
  const current=++generation;retry.hidden=true;box.dataset.tikzState="loading";status.textContent="Đang biên dịch TikZ gốc…";host.replaceChildren();if(fallback)fallback.hidden=false;
  if(source.length>100000){fail("Mã hình vượt giới hạn biên dịch trực tuyến.");return}
  if(!["tikzpicture","axis","circuitikz"].includes(env)){fail("Môi trường này cần bộ LaTeX riêng.");return}
  try{
   await loadTikzEngine();if(current!==generation||!box.isConnected)return;
   const tag=document.createElement("script");tag.type="text/tikz";tag.textContent=env==="axis"?"\\begin{tikzpicture}\n"+source+"\n\\end{tikzpicture}":source;
   const packages=tikzSourceOptions(source);if(Object.keys(packages).length)tag.setAttribute("data-tex-packages",JSON.stringify(packages));
   tag.setAttribute("data-render-timeout","30000");host.append(tag);
   timer=setTimeout(()=>{if(current===generation&&box.dataset.tikzState==="loading"){generation++;fail("TikZ chưa biên dịch thành công. Kiểm tra thư viện, macro hoặc kết nối.")}},45000);
  }catch(e){if(current===generation)fail(e.message)}
 }
 box.addEventListener("tikzjax-load-finished",e=>{
  if(!host.contains(e.target)||e.target.localName!=="svg"||box.dataset.tikzState!=="loading")return;
  clearTimeout(timer);box.dataset.tikzState="ready";status.textContent="Đã biên dịch mã TikZ gốc";if(fallback)fallback.hidden=true;retry.hidden=true;
 });
 retry.onclick=()=>run();
 // The bank lists up to 50 questions per batch: compile only near-visible figures.
 if(typeof IntersectionObserver==="function"){const io=new IntersectionObserver(items=>{if(items.some(x=>x.isIntersecting)){io.disconnect();run()}},{rootMargin:"150px"});io.observe(box)}else requestAnimationFrame(()=>{if(box.isConnected)run()});
 return box;
}

function renderTexList(inner,env,root,f,depth){
 const box=el("div",undefined,root);box.className="texList";
 let parts=[],start=0,label=null,brace=0,level=0,math="";
 for(let i=0;i<inner.length;i++){
  if(inner[i]==="\\"){
   let e=/^\\(begin|end)\s*\{([^{}]+)\}/.exec(inner.slice(i));if(e){level+=e[1]==="begin"?1:-1;i+=e[0].length-1;continue}
   if(inner.startsWith("\\(",i)||inner.startsWith("\\[",i)){math=inner[i+1]==="("?"\\)":"\\]";i++;continue}
   if(math&&math!=="$"&&math!=="$$"&&inner.startsWith(math,i)){math="";i++;continue}
   let it=/^\\(?:itemch|itemchoice|item)(?![A-Za-z])/.exec(inner.slice(i));
   if(it&&!brace&&!level&&!math){if(inner.slice(start,i).trim())parts.push({text:inner.slice(start,i),label});let p=i+it[0].length,o=C.group(inner,p,"[","]");label=o?o.value:"";start=o?o.end:p;i=start-1;continue}
   i++;continue
  }
  if(inner[i]==="$"){let d=inner[i+1]==="$"?"$$":"$";if(!math)math=d;else if(math===d)math="";i+=d.length-1;continue}
  if(inner[i]==="{")brace++;else if(inner[i]==="}")brace=Math.max(0,brace-1)
 }
 if(inner.slice(start).trim())parts.push({text:inner.slice(start),label});
 let n=0;for(let p of parts){let row=el("div",undefined,box);row.className="texListRow";if(p.label!==null){let mark=el("span",undefined,row);mark.className="texListLabel";if(p.label)render(p.label,mark,f,depth+1);else mark.textContent=env==="itemchoice"?String.fromCharCode(97+n)+")":env==="enumerate"?String(n+1)+".":"•";n++}let body=el("div",undefined,row);body.className="texListBody";render(p.text.trim(),body,f,depth+1)}
}


// V111: display compatibility, without changing original LaTeX or IDs.
function lhmNormalizeMath(s){
 const map={muT:"\\mu\\mathrm{T}",mum:"\\mu\\mathrm{m}",alphamax:"\\alpha_{\\max}",Deltal:"\\Delta l",Deltaa:"\\Delta a",RightarrowT:"\\Rightarrow T",Rightarrowf:"\\Rightarrow f",Leftrightarrowk:"\\Leftrightarrow k"};
 return String(s||"").replace(/\\([A-Za-z]+)\b/g,(all,k)=>Object.prototype.hasOwnProperty.call(map,k)?map[k]:all).replace(/\\nguon\s*\{([^{}]*)\}/g,(_,v)=>"\\text{ (Nguồn: "+v.replace(/([#$%&_])/g,"\\$1")+")}");
}
function lhmFindEnvEnd(s,from,env){
 const re=/\\(begin|end)\s*\{([^{}]+)\}/g;re.lastIndex=from;let n=1,m;
 while((m=re.exec(s))){if(m[2]!==env)continue;n+=m[1]==="begin"?1:-1;if(!n)return {start:m.index,end:re.lastIndex}}
 return null;
}
function lhmTableSplit(s){
 let rows=[],row=[],start=0,brace=0,env=0,math="",i=0;
 const cell=end=>{row.push(s.slice(start,end))};
 while(i<s.length){
  if(s[i]==="\\"){
   let e=/^\\(begin|end)\s*\{[^{}]+\}/.exec(s.slice(i));if(e){env=Math.max(0,env+(e[1]==="begin"?1:-1));i+=e[0].length;continue}
   if(s.startsWith("\\(",i)||s.startsWith("\\[",i)){math=s[i+1]==="("?"\\)":"\\]";i+=2;continue}
   if(math&&s.startsWith(math,i)){i+=math.length;math="";continue}
   if(s[i+1]==="\\"&&!brace&&!env&&!math){cell(i);rows.push(row);row=[];i+=2;const opt=C.group(s,i,"[","]");if(opt)i=opt.end;start=i;continue}
   i+=Math.min(2,s.length-i);continue
  }
  if(s[i]==="$"){let d=s[i+1]==="$"?"$$":"$";if(!math)math=d;else if(math===d)math="";i+=d.length;continue}
  if(s[i]==="{")brace++;else if(s[i]==="}")brace=Math.max(0,brace-1);
  else if(s[i]==="&"&&!brace&&!env&&!math){cell(i);start=i+1}
  i++;
 }
 cell(s.length);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
function lhmTableCell(raw){
 let t=raw.trim().replace(/^(?:\\(?:hline|toprule|midrule|bottomrule|addlinespace)\b(?:\[[^\]]*\])?\s*|\\(?:cline|cmidrule)\s*\{[^{}]*\}\s*)+/g,""),colspan=1,rowspan=1;
 for(let n=0;n<2;n++){let c=/^\\(multicolumn|multirow)(?![A-Za-z])/.exec(t);if(!c)break;let i=c[0].length,o=C.group(t,i,"[","]");if(o)i=o.end;const a=C.group(t,i),b=a&&C.group(t,a.end),d=b&&C.group(t,b.end);if(!d||!/^[1-9]\d?$/.test(a.value.trim()))break;const k=Number(a.value);if(c[1]==="multirow")rowspan=k;else colspan=k;t=d.value+t.slice(d.end);}
 return {text:t,colspan,rowspan};
}
function lhmRenderTable(inner,env,root,f,depth){
 let pos=0;if(env==="tabularx"){const w=C.group(inner,pos);if(!w)return false;pos=w.end}
 const opt=C.group(inner,pos,"[","]");if(opt)pos=opt.end;
 const spec=C.group(inner,pos);if(!spec)return false;
 const wrap=el("div",undefined,root);wrap.className="texTableScroll";wrap.setAttribute("role","region");wrap.setAttribute("aria-label","Bảng số liệu, có thể cuộn ngang");wrap.tabIndex=0;
 const table=el("table",undefined,wrap);table.className="texTable";
 let occupied=[];
 for(const rawRow of lhmTableSplit(inner.slice(spec.end))){const cells=rawRow.map(lhmTableCell);if(!cells.some(x=>x.text.trim()))continue;let tr=el("tr",undefined,table),col=0;
 for(const c of cells){if(occupied[col]>0&&!c.text.trim()&&c.colspan===1){col++;continue}while(occupied[col]>0)col++;let td=el("td",undefined,tr);td.colSpan=c.colspan;td.rowSpan=c.rowspan;render(c.text,td,f,depth+1);for(let k=0;k<c.colspan;k++)occupied[col+k]=c.rowspan;col+=c.colspan}
 occupied=occupied.map(x=>Math.max(0,(x||0)-1));
 }return true;
}


// V112: web equivalents of the bank's _lenh/lythuyet.tex.
const lhmEduEnvs=Object.freeze({
 phuongphap:["Phương pháp giải","method"],vidumau:["Bài mẫu","example"],dangmau:["Dạng mẫu","method",1],
 kienthuc:["Kiến thức cốt lõi","knowledge"],hoatdong:["Hoạt động","activity",1],
 emcobiet:["Em có biết","note"],emdahoc:["Em đã học","knowledge"],emcothe:["Em có thể","activity"],
 traloi:["Trả lời / ghi chú của em","solution"],vd:["Ví dụ","example"],
 loigiai:["Lời giải","solution"],chuy:["Chú ý","note"],luuy:["Lưu ý","note"],
 ghichu:["Ghi chú","note"],ghinho:["Ghi nhớ","knowledge"],
 dinhnghia:["Định nghĩa","knowledge"],dinhly:["Định lí","knowledge"],
 tinhchat:["Tính chất","knowledge"],nhanxet:["Nhận xét","note"],
 baitap:["Bài tập","example"],vidu:["Ví dụ","example"]
});
function lhmEduBox(root,title,tone){
 const box=el("section",undefined,root);box.className="lhmEduBlock lhmEdu-"+tone;
 const heading=el("h4",title,box);heading.className="lhmEduTitle";
 const body=el("div",undefined,box);body.className="lhmEduBody";return {box,heading,body};
}
function lhmIsTeaching(f){return !!f?.lhmTeaching||/^(?:lt|pp)\.tex$/i.test(f?.name||"")}
function lhmRenderEduEnv(env,inner,root,f,depth){
 if(!Object.prototype.hasOwnProperty.call(lhmEduEnvs,env))return false;
 const [title,tone,args]=lhmEduEnvs[env],b=lhmEduBox(root,title,tone);
 let body=inner,option=C.group(body,0,"[","]");if(option){render(option.value,b.heading,f,depth+1);body=body.slice(option.end)}
 if(args){const g=C.group(body,0);if(g){el("span"," · ",b.heading);render(g.value,b.heading,f,depth+1);body=body.slice(g.end)}}
 render(body,b.body,f,depth+1);return true;
}
function lhmEduExampleOptions(s,i,cmd,arg,root,f,depth){
 if(!lhmIsTeaching(f)||!["choice","choiceTF","choiceTFt","shortans"].includes(cmd)||!arg)return null;
 let p=arg.end,opts=[arg.value];const count=cmd==="shortans"?1:4;
 while(opts.length<count){const g=C.group(s,p);if(!g)return null;opts.push(g.value);p=g.end}
 if(cmd==="shortans"){let b=lhmEduBox(root,"Đáp số","solution");render(opts[0],b.body,f,depth+1);return p}
 const ds=cmd!=="choice",wrap=el("div",undefined,root);wrap.className="lhmEduOptions";
 const marked=[];opts.forEach((v,n)=>{const row=el("div",undefined,wrap);el("strong",ds?"abcd"[n]+") ":"ABCD"[n]+". ",row);if(/\\True(?![A-Za-z])/.test(v))marked.push(n);render(v.replace(/\\True(?![A-Za-z])/g,""),row,f,depth+1)});
 if(ds||marked.length===1){const label=ds?opts.map((_,n)=>"abcd"[n]+") "+(marked.includes(n)?"Đúng":"Sai")).join(" · "):"ABCD"[marked[0]];el("div","Đáp án nguồn: "+label,wrap).className="lhmEduAnswer"}
 return p;
}

function render(s,root,f,depth=0){
  if(depth>24){el("pre",s,root);return}
  s=String(s||"");let i=0;const add=t=>{if(!t)return;let lines=t.split(/(\n[ \t]*\n+|\n[ \t]*(?=(?:[a-d]\s*[.)]|[1-9]\d*\s*\)|Bước\s+\d+|Kết luận\s*:|Nhận xét\s*:|Áp dụng\s*:)))/i);for(let j=0;j<lines.length;j++){if(j%2){el("br",undefined,root);if(/\n[ \t]*\n/.test(lines[j]))el("br",undefined,root)}else if(lines[j])el("span",lines[j],root).className="textext"}};const display=t=>{let d=el("div",lhmNormalizeMath(t),root);d.className="texmath texDisplay"};
  while(i<s.length){
    if(s[i]==="$"){let delim=s[i+1]==="$"?"$$":"$",end=s.indexOf(delim,i+delim.length);if(end>=0){if(delim==="$$")display(s.slice(i,end+delim.length));else el("span",lhmNormalizeMath(s.slice(i,end+delim.length)),root).className="texmath";i=end+delim.length;continue}}
    if(s.startsWith("\\(",i)||s.startsWith("\\[",i)){let close=s[i+1]==="("?"\\)":"\\]",end=s.indexOf(close,i+2);if(end>=0){if(s[i+1]==="[")display(s.slice(i,end+2));else el("span",lhmNormalizeMath(s.slice(i,end+2)),root).className="texmath";i=end+2;continue}}
    if(s[i]!=="\\"){let j=i+1;while(j<s.length&&s[j]!=="\\"&&s[j]!=="$")j++;add(s.slice(i,j));i=j;continue}
    let m=/^\\([A-Za-z]+|.)/.exec(s.slice(i));if(!m){add(s[i++]);continue}
    let cmd=m[1],end=i+m[0].length,opt=C.group(s,end,"[","]");if(opt)end=opt.end;
    let arg=C.group(s,end);
    if(cmd==="begin"&&arg){
      let env=arg.value,match=lhmFindEnvEnd(s,arg.end,env),j=match?.start??-1;
      if(match){
        let inner=s.slice(arg.end,j);
        if(["tikzpicture","axis","circuitikz","pspicture","picture"].includes(env)){
          const source=s.slice(i,match.end),key=C.clean(source).replace(/\s+/g," ").trim(),url=f?.solutionFigure||manifest?.tikzImages?.[key];
          createTikzFigure(source,root,url,env);
        }
        else if(["tabular","tabularx","array","longtable"].includes(env)){if(!lhmRenderTable(inner,env,root,f,depth))el("pre",inner,root).className="texraw"}
        else if(lhmRenderEduEnv(env,inner,root,f,depth)){}
        else if(["itemchoice","itemize","enumerate","description"].includes(env))renderTexList(inner,env,root,f,depth);else if(["center","flushleft","flushright","multicols","minipage","quote","quotation","figure","table"].includes(env)){let b=el("div",undefined,root);b.className="texBlock "+env;let body=inner;const p=C.group(body,0,"[","]");if(p)body=body.slice(p.end);if(env==="multicols"||env==="minipage"){let g=C.group(body,0);if(g)body=body.slice(g.end)}render(body,b,f,depth+1)}
        else if(["align","align*","aligned","equation","equation*","gather","gather*","gathered","multline","multline*","cases"].includes(env)){const w=env==="cases"?"\\begin{cases}"+inner+"\\end{cases}":/^align/.test(env)?"\\begin{aligned}"+inner+"\\end{aligned}":/^gather|^multline/.test(env)?"\\begin{gathered}"+inner+"\\end{gathered}":inner;display("\\["+w+"\\]")}
        else{let d=el("details",undefined,root);el("summary","Khối LaTeX: "+env,d);el("pre",s.slice(i,match.end),d).className="texraw"}
        i=match.end;continue;
      }
    }
    const eduEnd=lhmEduExampleOptions(s,i,cmd,arg,root,f,depth);if(eduEnd!==null){i=eduEnd;continue}
    if(lhmIsTeaching(f)&&cmd==="loigiai"&&arg){const b=lhmEduBox(root,"Lời giải","solution");render(arg.value,b.body,f,depth+1);i=arg.end;continue}
    if(cmd==="Blythuyet"){el("h3","Lý thuyết",root).className="lhmEduHeading";i=end;continue}
    if(["chuy","luuy","ghichu","vidu","ghinho"].includes(cmd)&&arg){const b=lhmEduBox(root,({chuy:"Chú ý",luuy:"Lưu ý",ghichu:"Ghi chú",vidu:"Ví dụ",ghinho:"Ghi nhớ"})[cmd],cmd==="vidu"?"example":cmd==="ghinho"?"knowledge":"note");render(arg.value,b.body,f,depth+1);i=arg.end;continue}
    if(["haicotchay","kienthuccot"].includes(cmd)&&arg){const b=C.group(s,arg.end);if(b){const grid=el("div",undefined,root);grid.className="immini lhmEduColumns";render(arg.value,el("div",undefined,grid),f,depth+1);render(b.value,el("div",undefined,grid),f,depth+1);i=b.end;continue}}
    if(cmd==="captionof"&&arg){const b=C.group(s,arg.end);if(b){const caption=el("div",undefined,root);caption.className="lhmEduCaption";render(b.value,caption,f,depth+1);i=b.end;continue}}
    if(cmd==="input"&&arg&&/(?:^|\/)_lenh\/lythuyet\.tex$/.test(arg.value.trim())){i=arg.end;continue}
    if(["immini","imminiL","imminiR"].includes(cmd)&&arg){let b=C.group(s,arg.end);if(b){let grid=el("div",undefined,root);grid.className="immini";render(arg.value,el("div",undefined,grid),f,depth+1);render(b.value,el("div",undefined,grid),f,depth+1);i=b.end;continue}}
    if(cmd==="includegraphics"&&arg){let url=readImage(f,arg.value);if(url){let im=el("img",undefined,root);im.className="diagram";im.src=url;im.alt="Hình từ ngân hàng đề";im.onerror=()=>im.replaceWith(el("span","Không tải được hình: "+arg.value))}else el("div","Thiếu hình nguồn: "+arg.value,root).className="warning";i=arg.end;continue}
    if(cmd==="resizebox"&&arg){let b=C.group(s,arg.end),c=b&&C.group(s,b.end);if(c){render(c.value,root,f,depth+1);i=c.end;continue}}
    if(["textbf","indam","textit","emph","underline","text","mathrm","boxed"].includes(cmd)&&arg){let b=el(["textbf","indam"].includes(cmd)?"strong":cmd==="textit"||cmd==="emph"?"em":"span",undefined,root);render(arg.value,b,f,depth+1);i=arg.end;continue}
    if(["item","itemch","itemchoice","\\","par","newline","linebreak","smallskip","medskip","bigskip"].includes(cmd)){el("br",undefined,root);if(["item","itemch","itemchoice"].includes(cmd))add(opt?opt.value+" ":"• ");i=end;continue}
    if(cmd==="dangbt"&&arg){i=arg.end;continue}
    if(cmd==="nguon"&&arg){let b=el("small"," (Nguồn: "+arg.value+")",root);b.className="textext";i=arg.end;continue}
    if(["label","vspace","hspace","setlength","addtolength"].includes(cmd)&&arg){i=arg.end;if(["setlength","addtolength"].includes(cmd)){let b=C.group(s,i);if(b)i=b.end}continue}
    if(["section","subsection","subsubsection","paragraph","subparagraph","caption","textnormal","textrm","textsf","texttt","mbox"].includes(cmd)&&arg){let b=el(/section|paragraph/.test(cmd)?(cmd==="section"?"h2":cmd==="subsection"?"h3":cmd==="subsubsection"?"h4":"h5"):"span",undefined,root);if(/section|paragraph/.test(cmd))b.className="lhmEduHeading";render(arg.value,b,f,depth+1);i=arg.end;continue}
    if(["hoac","heva"].includes(cmd)&&arg){display("\\["+lhmNormalizeMath("\\"+cmd+"{"+arg.value+"}")+"\\]");i=arg.end;continue}
    if(cmd==="textcolor"&&arg){let b=C.group(s,arg.end);if(b){let span=el("span",undefined,root),color=arg.value.trim();if(/^(red|blue|green|black|gray|purple|orange|brown)$/.test(color))span.style.color=color;render(b.value,span,f,depth+1);i=b.end;continue}}
    if(cmd==="color"&&arg){i=arg.end;continue}
    if(["True","bfseries","itshape","rmfamily","allowbreak","protect"].includes(cmd)){i=end;continue}
    if(["noindent","centering","displaystyle","small","footnotesize","quad","qquad","!"," ",",",";"].includes(cmd)){add(" ");i=end;continue}
    if(["%","&","_","#","{","}","$"].includes(cmd)){add(cmd);i=end;continue}
    add(m[0]);i=end;
  }
}
function addQuestionFigure(q,root){if(q.teacherDraft&&!q.teacherDraft.sameStem)return;const url=manifest?.questionFigures?.[key(q)];if(typeof url!=="string"||!/^bank-tikz\/[A-Za-z0-9_-]+\.svg$/.test(url))return;const im=el("img",undefined,root);im.className="diagram";im.alt="Hình minh họa đề bài";im.src=url;im.onerror=()=>im.replaceWith(el("p","Không tải được hình minh họa."));}
function visibleIssues(q){return (q.issues||[]).filter(x=>{if(x!=="TikZ cần biên dịch SVG")return true;if(manifest?.solutionFigures?.[key(q)]&&!/\\begin\{tikzpicture\}/.test(q.text)&&q.options.every(o=>!/\\begin\{tikzpicture\}/.test(o.text)))return false;let figs=[q.text,q.solution,...q.options.map(o=>o.text)].flatMap(t=>[...String(t||"").matchAll(/\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g)]);return !figs.length||figs.some(m=>!manifest?.tikzImages?.[C.clean(m[0]).replace(/\s+/g," ").trim()]);});}
function key(q){return (q.fileId||"pilot")+":"+q.id+(q.variant!==undefined?":"+q.variant:"")}

function displayChapter(f){if(f.subject==="Toán"&&f.grade==="Lớp 10"&&/^Chương 3:?\s+Hệ thức lượng trong tam giác$/i.test(f.chapter))return "Chương III. Hệ thức lượng trong tam giác";return f.chapter}
function displayLesson(f){let s=f.lesson.replace(/^L\d+C\d+\s*/i,"");if(f.subject==="Toán"&&f.grade==="Lớp 10"&&/^Bài 6[:.]?\s*(?:Định lý Sin định lý Cosin|Định lý Cosin và Định lý Sin)$/i.test(s))return "Bài 6. Định lý Sin và Cosin";return s.replace(/^Bài\s+(\d+)\s*:\s*/i,"Bài $1. ")}
function role(f){let p=f.path.split("/");if(p.includes("_lenh"))return "Mẫu lệnh LaTeX";if(p.includes("tikz"))return "Hình TikZ nguồn";if(/^lt\.tex$/i.test(f.name))return "Lý thuyết";if(/^pp\.tex$/i.test(f.name))return "Phương pháp";return "Bài tập"}
function displayFile(f){if(f.importTitle)return f.importTitle;let extra=f.path.split("/").slice(5,-1).filter(x=>x!=="de"&&x!=="tikz").join(" / ");let n=f.name==="de.tex"?"Đề bài":f.name==="lt.tex"?"Lý thuyết":f.name==="pp.tex"?"Phương pháp":f.name.replace(/\.tex$/i,"");return (extra?extra+" / ":"")+n}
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
function setBankDrawer(open){open=!!open&&matchMedia("(max-width:960px)").matches&&!student;document.body.classList.toggle("bankDrawer",open);$("mobileBank").setAttribute("aria-expanded",String(open));$("bankBackdrop").hidden=!open}
$("mobileBank").onclick=()=>setBankDrawer(!document.body.classList.contains("bankDrawer"));
$("browseBank").onclick=()=>setBankDrawer(true);$("closeBank").onclick=()=>setBankDrawer(false);$("bankBackdrop").onclick=()=>setBankDrawer(false);
window.matchMedia("(max-width:960px)").addEventListener("change",()=>setBankDrawer(false));
const loadingFiles=new Map();
async function getFile(f){
 if(cache.has(f.id))return cache.get(f.id);
 if(!loadingFiles.has(f.id))loadingFiles.set(f.id,(async()=>{
  let r=await fetch("bank-src/"+f.sha+".tex");if(!r.ok)throw Error("Không tải được "+f.name+" (HTTP "+r.status+")");
  let raw=await r.text(),parsed=C.parse(raw).map(q=>({...q,fileId:f.id}));let v={raw,rows:parsed};cache.set(f.id,v);return v;
 })());
 try{return await loadingFiles.get(f.id)}finally{loadingFiles.delete(f.id)}
}
function bankMode(){leaveProjection();refreshAdminUI();document.body.classList.remove("publicFinished");$("guestScore").hidden=true;stopClock();closeInk();setBankDrawer(false);student=false;document.body.classList.remove("student","presenting");$("catalogView").hidden=false;$("presentView").hidden=true;$("shareBox").hidden=true;error("")}
function setRows(newRows){rows=newRows;picked=new Set();$("filters").hidden=!rows.length;let d=$("dang");d.replaceChildren(new Option("Mọi dạng bài",""));for(const x of [...new Set(rows.map(q=>q.dang))])d.add(new Option(x,x));$("questionSearch").value="";$("kind").value="";$("level").value="";$("validOnly").checked=false;filter()}
async function openFile(f){
 let seq=++loadSeq;bankMode();bankLessonAll=false;active=f;refreshGithubBankLinks();for(let b of $("tree").querySelectorAll("button"))b.classList.toggle("active",b.dataset.file===f.id);
 $("breadcrumb").textContent=[f.subject,f.grade,displayChapter(f),displayLesson(f)].join(" › ");$("lessonTitle").textContent=displayLesson(f)+" · "+displayFile(f);$("loadStatus").textContent="Đang đọc LaTeX…";$("fileActions").hidden=false;$("documentSource").hidden=true;setRows([]);
 try{let data=await getFile(f);if(seq!==loadSeq)return;const teaching=lhmIsTeaching(f);setRows(teaching?[]:data.rows);$("loadStatus").textContent=teaching?role(f)+" · Đọc trực tiếp nội dung LaTeX nguồn":data.rows.length+" câu · "+data.rows.filter(q=>q.gradable).length+" câu có cấu trúc đáp án hợp lệ (chưa duyệt nội dung).";if(teaching||!rows.length){const dest=$("documentSource");dest.hidden=false;dest.replaceChildren();if(role(f)==="Lý thuyết"||role(f)==="Phương pháp"){const content=C.clean(data.raw).replace(/\\input\s*\{[^{}]*\}/g,"").trim();const placeholder=/Chưa soạn|Các ý kiến thức cốt lõi của bài/i.test(content);if(placeholder)el("p","Tệp nguồn đang là mẫu, chưa có nội dung hoàn chỉnh. Không tự sinh lý thuyết.",dest).className="warning";if(content){const view=el("div",undefined,dest);view.className="lhmTeachingDocument";render(content,view,{...f,lhmTeaching:true});}else el("p","Tệp nguồn chưa có nội dung.",dest);const details=el("details",undefined,dest);el("summary","Xem mã TeX nguồn",details);el("pre",data.raw,details);typeset([dest])}else{dest.textContent="Tệp này không có câu hỏi tương tác.";if(data.raw.trim()){const d=el("details",undefined,dest);el("summary","Xem mã TeX nguồn",d);el("pre",data.raw,d)}}}}
 catch(e){if(seq===loadSeq){$("loadStatus").textContent=e.message;error(e.message)}}
}
$("loadLesson").onclick=async()=>{if(!active)return;bankLessonAll=true;let seq=++loadSeq;let same=manifest.files.filter(f=>lessonKey(f)===lessonKey(active)&&role(f)==="Bài tập");$("loadStatus").textContent="Đang đọc "+same.length+" tệp…";let data=await Promise.allSettled(same.map(getFile));if(seq!==loadSeq)return;let list=data.filter(x=>x.status==="fulfilled").flatMap(x=>x.value.rows);let seen=new Set();list=list.filter(q=>{let k=q.text+"|"+JSON.stringify(q.options)+"|"+q.answer;if(seen.has(k))return false;seen.add(k);return true});setRows(list);$("documentSource").hidden=true;$("lessonTitle").textContent=displayLesson(active);$("loadStatus").textContent=list.length+" câu sau khi loại trùng nội dung chính xác · "+data.filter(x=>x.status==="rejected").length+" tệp không đọc được."};
function catalogGroupName(q){return String(q.dang||"Chưa phân dạng").trim()||"Chưa phân dạng"}
function catalogGroupSort(list){const order=["TN","DS","TLN","TL"],groups=new Map();for(const q of list){const d=catalogGroupName(q);if(!groups.has(d))groups.set(d,[]);groups.get(d).push(q)}return [...groups].sort((a,b)=>a[0]==="Chưa phân dạng"?b[0]==="Chưa phân dạng"?0:1:b[0]==="Chưa phân dạng"?-1:0).flatMap(([,qs])=>qs.slice().sort((a,b)=>(order.indexOf(a.kind)<0?4:order.indexOf(a.kind))-(order.indexOf(b.kind)<0?4:order.indexOf(b.kind))))}
function filter(){
 let term=$("questionSearch").value.toLocaleLowerCase("vi").trim();filtered=rows.filter(q=>(!term||[q.text,q.sourceId,q.dang].join(" ").toLocaleLowerCase("vi").includes(term))&&(!$("kind").value||q.kind===$("kind").value)&&(!$("level").value||q.level===$("level").value)&&(!$("dang").value||q.dang===$("dang").value)&&(!$("validOnly").checked||q.gradable));
 filtered=catalogGroupSort(filtered);const groupCounts=new Map(),kindCounts=new Map();for(const q of filtered){const d=catalogGroupName(q),k=JSON.stringify([d,q.kind]);groupCounts.set(d,(groupCounts.get(d)||0)+1);kindCounts.set(k,(kindCounts.get(k)||0)+1)}
 let box=$("questionList");box.replaceChildren();if(!rows.length)return;el("p",filtered.length+" / "+rows.length+" câu phù hợp",box).className="muted";
 let shown=0;const addMore=()=>{let batch=filtered.slice(shown,shown+Math.max(50,shown===0?bankRestoreLimit:0));for(const [i,q] of batch.entries()){const prevQ=filtered[shown+i-1],d=catalogGroupName(q),newGroup=!prevQ||catalogGroupName(prevQ)!==d;if(newGroup){const heading=el("h3","Dạng: "+d+" · "+groupCounts.get(d)+" câu",box);heading.className="catalogGroupHeading"}if(newGroup||prevQ.kind!==q.kind){const heading=el("h4",({TN:"I. Trắc nghiệm",DS:"II. Đúng / Sai",TLN:"III. Trả lời ngắn",TL:"IV. Tự luận"}[q.kind]||q.kind)+" · "+kindCounts.get(JSON.stringify([d,q.kind]))+" câu",box);heading.className="catalogKindHeading"}let card=el("div",undefined,box);card.className="qcard";card.dataset.questionKey=key(q);let label=el("label",undefined,card),ck=el("input",undefined,label);ck.type="checkbox";ck.checked=picked.has(key(q));ck.onchange=()=>{if(ck.checked)picked.add(key(q));else picked.delete(key(q));updatePickedCount()};label.classList.add("lhmQuestionHeading");label.append(" "+(q.sourceId||"Câu "+q.id)+" · "+q.kind+" ");lhmDifficultyBadge(q.level,label);el("div",q.dang,card).className="meta";let prev=el("div",undefined,card);prev.className="preview";render(q.text,prev,files.get(q.fileId));addQuestionFigure(q,prev);if(q.options.length){let opts=el("div",undefined,prev);opts.className="catalogOptions "+(q.kind==="DS"?"catalogTF":"");q.options.forEach((o,i)=>{let row=el("div",undefined,opts);row.className="catalogOption";el("strong",q.kind==="DS"?"abcd"[i]+")":"ABCD"[i]+".",row);let body=el("div",undefined,row);render(o.text,body,files.get(q.fileId))})}if(!q.gradable||visibleIssues(q).length)el("div",visibleIssues(q).join(" · ")||"Tự luận / chưa chấm tự động",card).className="warning";let buttons=el("div",undefined,card);buttons.className="actions qShareToolbar";el("button","Chiếu ngay",buttons).onclick=()=>begin([q]);const copyBtn=el("button","Sao chép link",buttons);copyBtn.className="quickCopy";copyBtn.onclick=()=>quickCopyQuestion(q,copyBtn);el("button","QR / Gửi link",buttons).onclick=()=>{begin([q]);share()};if(q.fileId){const admin=el("div",undefined,card);admin.className="adminEditCard adminQuestionTools";admin.hidden=!canEdit();const toolbar=el("div",undefined,admin);toolbar.className="qAdminToolbar";
const view=el("button","Xem lời giải",toolbar);view.type="button";view.className="qAdminView";view.onclick=()=>openAdminQuestion(q,"view",card);
function groupMenu(label,items,cls){const menu=el("details",undefined,toolbar);menu.className="qAdminMenu "+cls;const summary=el("summary",label,menu);const body=el("div",undefined,menu);body.className="qAdminMenuBody";menu.addEventListener("toggle",()=>{if(menu.open)for(const other of toolbar.querySelectorAll("details[open]"))if(other!==menu)other.open=false});for(const item of items){const b=el("button",item[0],body);b.type="button";b.onclick=()=>{menu.open=false;item[1]()}}return menu}
groupMenu("Chỉnh sửa", [["Sửa lời giải",()=>openAdminQuestion(q,"solution",card)],["Sửa câu hỏi",()=>openAdminQuestion(q,"question",card)],["Thay thế câu",()=>openAdminQuestion(q,"replace",card)]],"qAdminEditMenu");
const aiItems=[["AI viết lại lời giải",()=>openAdminQuestion(q,"ai-solution",card)],["AI chuẩn hóa cấu trúc",()=>openAdminQuestion(q,"ai-structure",card)]];
if($("videoPromptDialog"))aiItems.push(["Tạo video bài giảng",()=>openVideoPrompt([q],"lecture")],["AI tạo truyện tranh V100",()=>openVideoPrompt([q],"story")],["Video 2D nhanh",()=>openVideoPrompt([q],"fast")],["Reel sổ tay màu nước viết tay V110",()=>openVideoPrompt([q],"reel-water")],["Reel vở ô ly viết tay V110",()=>openVideoPrompt([q],"reel-grid")]);
groupMenu("AI khác",aiItems,"qAdminAiMenu");const sol=el("div",undefined,admin);sol.className="adminSolutionPreview";sol.hidden=true;}}shown+=batch.length;if(shown<filtered.length){let more=el("button","Xem thêm "+Math.min(50,filtered.length-shown)+" câu",box);more.onclick=()=>{more.remove();addMore()}}typeset([box])};addMore();bankRestoreLimit=0;updatePickedCount();refreshRandom();
}
for(const id of ["questionSearch","kind","level","dang","validOnly"])$(id).addEventListener(id==="questionSearch"?"input":"change",filter);
let randomRun=null,lastRandom=null;
function randomPool(){return filtered.filter(q=>!q.issues?.includes("Lời giải thiếu dấu ngoặc")&&!q.issues?.includes("Thiếu hoặc sai cấu trúc đáp án"))}
function refreshRandom(){const n=randomPool().length;$("randomCount").max=n;$("randomCount").disabled=!n;$("randomStart").disabled=!n;$("randomAvailable").textContent="Có "+n+" câu theo bộ lọc";if(n&&Number($("randomCount").value)>n)$("randomCount").value=n;}
function sampleRandom(pool,n,previous){const copy=pool.slice();for(let i=copy.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]]}let selected=copy.slice(0,n);if(previous&&previous.length===n&&n<copy.length&&selected.every(q=>previous.includes(key(q)))){let other=copy.slice(n).find(q=>!previous.includes(key(q)));if(other)selected[n-1]=other;}return selected;}
function startRandom(pool,n){if(!Number.isInteger(n)||n<1||n>pool.length){error("Nhập số câu từ 1 đến "+pool.length+".");return}const signature=pool.map(key).join("|");let qs=sampleRandom(pool,n,lastRandom?.signature===signature?lastRandom.keys:null);if(n===pool.length&&n>1&&lastRandom?.signature===signature&&orderedQuestions(qs).map(key).join("|")===lastRandom.keys.join("|")){let j=qs.findIndex((q,i)=>i>0&&q.kind===qs[0].kind);if(j>0)[qs[0],qs[j]]=[qs[j],qs[0]];}lastRandom={signature,keys:orderedQuestions(qs).map(key)};begin(qs);randomRun={pool:pool.slice(),n};$("randomAgain").hidden=false;}
$("randomStart").onclick=()=>startRandom(randomPool(),Number($("randomCount").value));$("randomAgain").onclick=()=>{if(!student&&randomRun){let {pool,n}=randomRun;startRandom(pool,n)}};
function begin(qs){randomRun=null;$("randomAgain").hidden=true;if(!qs.length){error("Chưa có câu để chiếu.");return}queue=orderedQuestions(qs);pos=0;answers={};checkedState={};examMode=false;submitted=false;examToken="";startedAt=Date.now();finishedAt=0;deadline=0;document.body.classList.remove("publicFinished");$("guestScore").hidden=true;stopClock();document.body.classList.remove("examStudent","submitted");$("catalogView").hidden=true;$("presentView").hidden=false;document.body.classList.add("presenting");setBankDrawer(false);error("");show();window.scrollTo(0,0)}
function pickedQuestions(){return rows.filter(q=>picked.has(key(q)))}
function updatePickedCount(){const n=pickedQuestions().length;$("pickedCount").textContent="Đã chọn "+n+" câu";$("sharePicked").textContent="Gửi các câu đã chọn ("+n+")";$("sharePicked").disabled=!n;$("selected").disabled=!n;$("clearPicked").disabled=!n;$("pickFiltered").disabled=!filtered.length;refreshVideoButtons()}
$("practice").onclick=()=>begin(filtered);$("selected").onclick=()=>begin(pickedQuestions());
$("pickFiltered").onclick=()=>{for(const q of filtered)picked.add(key(q));filter()};
$("clearPicked").onclick=()=>{picked.clear();filter()};
$("sharePicked").onclick=()=>{const qs=pickedQuestions();if(!qs.length)return;try{if(qs.length>1)C.encodeExam(orderedQuestions(qs));begin(qs);if(qs.length===1)share();else shareExam()}catch(e){error(e.message);alert(e.message)}};
function lhmDifficultyInfo(level){
 const labels={NB:"Nhận biết",TH:"Thông hiểu",VD:"Vận dụng",VDC:"Vận dụng cao"};
 const ranks={NB:1,TH:2,VD:3,VDC:4};
 const rank=ranks[level]||0;return {rank,label:rank?labels[level]:"Chưa gán mức",stars:"★".repeat(rank)};
}
function lhmDifficultyText(level){const d=lhmDifficultyInfo(level);return d.rank?d.stars+" "+d.label+" ("+level+")":d.label}
function lhmDifficultyBadge(level,host){
 const d=lhmDifficultyInfo(level),span=el("span",undefined,host);span.className="lhmDifficultyBadge"+(d.rank?"":" lhmDifficultyUnset");
 if(d.rank){const stars=el("span",d.stars,span);stars.className="lhmDifficultyStars";stars.setAttribute("aria-hidden","true");el("span",level,span);span.title=d.label+" · "+d.rank+" sao";span.setAttribute("aria-label",span.title)}else span.textContent=d.label;
 return span;
}
const kinds=["TN","DS","TLN"],levels=["NB","TH","VD","VDC"];
for(const level of levels)for(const kind of kinds){let label=el("label",kind+" · "+lhmDifficultyInfo(level).stars+" "+level,$("matrix"));label.className="matrixcell";let n=el("input",undefined,label);n.type="number";n.min=0;n.value=0;n.id="m"+kind+level}
$("matrixToggle").onclick=()=>$("matrixPanel").hidden=!$("matrixPanel").hidden;
$("matrixStart").onclick=()=>{let out=[];for(const l of levels)for(const k of kinds){let n=Number($("m"+k+l).value),pool=filtered.filter(q=>q.gradable&&q.kind===k&&q.level===l);if(!Number.isInteger(n)||n<0||n>pool.length){error(k+" "+l+": chỉ có "+pool.length+" câu hợp lệ, yêu cầu "+n);return}for(let i=pool.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}out.push(...pool.slice(0,n))}begin(out.sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)))};

function labelType(k){return {TN:"Trắc nghiệm",DS:"Đúng / Sai",TLN:"Trả lời ngắn",TL:"Tự luận"}[k]||k}
function show(){if(examLock&&!canViewFinished()){showLockedExam();return}closeMobileTools();$("solution").disabled=false;$("studentPen").disabled=false;
 if(submitted&&!canViewFinished()){summary();return}let q=queue[pos];if(!q)return;shown=false;revealedMode="";$("feedback").replaceChildren();$("feedback").className="";$("shareBox").hidden=true;$("rawView").hidden=true;
 const nav=navigationInfo(queue,pos);
 $("progress").textContent=partName(q.kind)+" · Câu "+nav.partNumber+"/"+(nav.group?.items.length||1)+" · "+labelType(q.kind);
 $("slideCounter").textContent=(nav.rank+1)+" / "+queue.length+(nav.mixed?" · Số gốc "+(pos+1):"");
 $("progress").title="Câu số "+(pos+1)+" trong đề đã lưu";
 document.body.classList.toggle("practiceReview",allowReview()&&examMode&&!submitted);updateReviewButtons();$("reveal").textContent="Đáp án";refreshAdminUI();
 let box=$("question");box.replaceChildren();box.classList.remove("withFigures");box.dataset.kind=q.kind;
 if(isQuestionLocked()&&!canViewFinished()){closeInk();resetInk();const panel=el("div",undefined,box);panel.className="noticePanel";el("h2","🔒 Câu này đã bị khóa",panel);el("p","Đáp án đã nhập trước khi vi phạm được giữ nguyên; không thể sửa hoặc xem lời giải.",panel);el("p","Cảnh báo "+violations.length+"/3. Hãy chuyển sang câu khác.",panel);$("check").hidden=true;$("solution").hidden=true;$("solution").disabled=true;$("reveal").hidden=true;$("studentPen").disabled=true;$("prev").disabled=nav.rank<=0;$("next").disabled=nav.rank>=queue.length-1;$("submitExam").hidden=submitted;$("studentToc").hidden=!examMode;$("returnScore").hidden=!submitted;updateExamProgress();return}
 if(canViewFinished()){const note=el("p",isQuestionLocked()?"🔒 Câu từng bị khóa · Chỉ xem lại, đáp án đã lưu không thay đổi.":"Chế độ xem lại · Không chỉnh sửa bài đã nộp.",box);note.className="noticePanel"}
 let f=files.get(q.fileId),a=answers[key(q)];if(q.teacherDraft)el("p","BẢN GIÁO VIÊN ĐÃ DUYỆT · Chưa đồng bộ GitHub. Bấm Sửa LaTeX để lưu chính thức.",box).className="noticePanel";if(student&&f)document.title=lessonShareName([q])+" · Lớp Học Thầy Minh";$("slideLesson").textContent=f?[f.subject,f.grade,displayLesson(f)].join(" · "):"Bài tập luyện tập";
 if(q.variant!==undefined)el("p","Bài đổi số "+q.variant,box).className="meta";
 let prompt=el("div",undefined,box);prompt.className="questionPrompt";render(q.text,prompt,f);addQuestionFigure(q,prompt);
 function changed(){if(examMode&&deadline&&Date.now()>=deadline){finishExam(true);return}syncSelection();saveExam();updateExamProgress();delete checkedState[key(q)];clearMarks();$("feedback").replaceChildren();revealedMode="";updateReviewButtons();$("reveal").textContent="Đáp án"}
 if(q.kind==="TN"){
   let opts=el("div",undefined,box);opts.className="choiceGrid";
   q.options.forEach((o,i)=>{let l=el("label",undefined,opts);l.className="option";l.dataset.index=i;
     let inp=el("input",undefined,l);inp.type="radio";inp.name="answer";inp.checked=a===i;inp.onchange=()=>{if(submitted||pendingViolation||isQuestionLocked())return;answers[key(q)]=i;changed()};
     let letter=el("span","ABCD"[i],l);letter.className="choiceLetter";let t=el("span",undefined,l);t.className="choiceText";render(o.text,t,f)});
 }else if(q.kind==="DS"){
   let table=el("div",undefined,box);table.className="tfTable";
   let th=el("div",undefined,table);th.className="tfHead";el("span","Mệnh đề",th);el("span","Lựa chọn",th);
   q.options.forEach((o,i)=>{let row=el("div",undefined,table);row.className="tfRow";let d=el("div",undefined,row);d.className="tfText";let idx=el("strong","abcd"[i]+") ",d);render(o.text,d,f);
     let r=el("div",undefined,row);r.className="tf";for(let v of [true,false]){let l=el("label",undefined,r);l.dataset.index=i;l.dataset.value=String(v);let inp=el("input",undefined,l);inp.type="radio";inp.name="tf"+i;inp.checked=a?.[i]===v;inp.onchange=()=>{if(submitted||pendingViolation||isQuestionLocked())return;(answers[key(q)]??={})[i]=v;changed()};let icon=el("span",v?"✓":"✕",l);icon.className="tfIcon";el("span",v?"Đúng":"Sai",l)}
   });
 }else{
   let wrap=el("div",undefined,box);wrap.className="shortWrap";let l=el("label","Đáp án của em",wrap);
   let inp=el(q.kind==="TL"?"textarea":"input",undefined,wrap);inp.id="shortAnswer";l.htmlFor=inp.id;inp.placeholder=q.kind==="TLN"?"Nhập kết quả":"Nhập bài giải để tự đối chiếu";inp.value=a||"";inp.autocomplete="off";if(q.kind==="TLN")inp.inputMode="decimal";inp.oninput=()=>{if(submitted||pendingViolation||isQuestionLocked())return;answers[key(q)]=inp.value;changed()};
 }
 if(!q.gradable&&q.kind!=="TL")el("p","Câu nguồn chưa đủ cấu trúc chấm điểm; cần giáo viên kiểm tra.",box).className="warning";
 if(!student&&visibleIssues(q).length)el("p",visibleIssues(q).join(" · "),box).className="warning";
 $("check").disabled=allowReview()&&!q.gradable;$("prev").disabled=nav.rank<=0;$("next").disabled=nav.rank>=queue.length-1;$("variant").disabled=!!q.teacherDraft||!C.variant(q,0);$("share").disabled=!!q.teacherDraft;$("quickCopySlide").disabled=!!q.teacherDraft;$("shareExam").disabled=!queue.length||queue.some(q=>q.teacherDraft);updateExamProgress();$("submitExam").hidden=submitted;$("studentToc").hidden=!examMode;$("returnScore").hidden=!submitted;$("studentPen").hidden=!student;$("reportBtn").hidden=true;for(const input of box.querySelectorAll("input,textarea"))input.disabled=submitted;
 layoutFigures(box);
 $("slideScroll").scrollTop=0;closeInk();resetInk();
 for(const im of box.querySelectorAll("img")){im.tabIndex=0;im.title="Bấm để phóng to hình";im.onclick=()=>openMedia(im);im.onkeydown=e=>{if(e.key==="Enter")openMedia(im)}}
 syncSelection();if(projectionActive())updateFocusBar();
 typeset([box])
}
function layoutFigures(box){
 let prompt=box.querySelector(".questionPrompt");if(!prompt)return;
 let media=[...prompt.querySelectorAll(".tikzLiveFigure,img.diagram")].filter(n=>n.classList.contains("tikzLiveFigure")||!n.closest(".tikzLiveFigure"));if(!media.length)return;
 let content=el("div");content.className="slideQuestionText";let aside=el("aside");aside.className="slideFigurePanel";el("div","HÌNH MINH HỌA",aside).className="figureHeading";
 for(let im of media){let figure=el("figure",undefined,aside);figure.append(im);let z=el("button","Phóng to hình",figure);z.onclick=()=>openMedia(im)}
 for(const grid of prompt.querySelectorAll(".immini")){if(grid.children.length===2&&!grid.children[1].textContent.trim()&&!grid.children[1].querySelector("img,table"))grid.classList.add("figureMoved")}
 for(let n of [...box.childNodes])content.append(n);
 box.append(content,aside);box.classList.add("withFigures");
}

function syncSelection(){for(const n of $("question").querySelectorAll(".option,.tf label"))n.classList.toggle("chosen",!!n.querySelector("input:checked"))}
function clearMarks(){for(const n of $("question").querySelectorAll(".correct,.incorrect"))n.classList.remove("correct","incorrect")}
function mark(q,revealAll){
 clearMarks();if(!q.gradable)return;let a=answers[key(q)];
 if(q.kind==="TN")for(const n of $("question").querySelectorAll(".option")){let i=Number(n.dataset.index),ok=q.options[i]?.correct;if((revealAll||a===i)&&ok)n.classList.add("correct");else if(a===i&&!ok)n.classList.add("incorrect")}
 if(q.kind==="DS")for(const n of $("question").querySelectorAll(".tf label")){let i=Number(n.dataset.index),v=n.dataset.value==="true",ok=q.options[i]?.correct===v;if((revealAll||a?.[i]===v)&&ok)n.classList.add("correct");else if(a?.[i]===v&&!ok)n.classList.add("incorrect")}
 if(q.kind==="TLN"&&a!==undefined&&a!=="")$("shortAnswer")?.classList.add(C.score(q,a)===1?"correct":"incorrect")
}
const VIP_API="https://lop-hocthayminh-vip.lienminh102.workers.dev";
let vipToken="",vipName="",vipExpires=0,vipReview=false,vipPhone="",vipDeviceRef="";
try{vipToken=sessionStorage.getItem("lhm-online-vip-token")||""}catch{}
const VIP_DEVICE_KEY="lhm-vip-device-v1";
function vipDevice(){try{let d=localStorage.getItem(VIP_DEVICE_KEY);if(!/^[a-f0-9]{64}$/.test(d||"")){d=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");localStorage.setItem(VIP_DEVICE_KEY,d)}if(localStorage.getItem(VIP_DEVICE_KEY)!==d)throw Error("storage");return d}catch{throw Error("Không lưu được mã thiết bị. Hãy dùng trình duyệt thường.")}}
async function displayVipMachine(){try{const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(vipDevice()));const ref=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("").slice(0,12).toUpperCase();$("vipMachineRef").textContent="Mã máy: "+ref}catch{$("vipMachineRef").textContent="Không đọc được mã máy."}}
async function vipApi(path,data,token=vipToken){
 const r=await fetch(VIP_API+path,{method:data===undefined?"GET":"POST",cache:"no-store",credentials:"omit",headers:{...(token?{"Authorization":"Bearer "+token}:{}),...(path.startsWith("/api/vip/")?{"X-VIP-Device":vipDevice()}:{}),...(data===undefined?{}:{"Content-Type":"application/json"})},...(data===undefined?{}:{body:JSON.stringify(data)})});
 let v;try{v=await r.json()}catch{throw Error("Máy chủ VIP chưa sẵn sàng.")}
 if(!r.ok){const e=Error(v.error||"Không kết nối được VIP");e.status=r.status;throw e}return v;
}
function syncVipUI(){
 const on=!!vipName&&vipExpires>Date.now();for(const id of ["vipHome","vipSlide"]){$(id).textContent=on?"VIP · "+vipName:"Đăng nhập VIP";$(id).title=on?"Quản lý phiên VIP":"Nhập mã VIP";}
 $("vipLogout").hidden=!on;$("vipIdentity").textContent=on?"Đã đăng nhập: "+vipName+(vipPhone?" · "+vipPhone:"")+(vipDeviceRef?" · Máy "+vipDeviceRef.toUpperCase():""):"Mỗi mã VIP chỉ kích hoạt trên một trình duyệt. Không đổi máy; không xóa dữ liệu trang.";
 if(queue.length)updateReviewButtons();
}
function clearVip(){vipEpoch++;vipVerifyFlight=null;vipToken="";vipName="";vipExpires=0;vipReview=false;vipPhone="";vipDeviceRef="";try{sessionStorage.removeItem("lhm-online-vip-token")}catch{}syncVipUI();$("feedback").replaceChildren();clearMarks();if(submitted&&queue.length)summary()}

/* Saved VIP: opt-in, encrypted browser-local CODE, never in links or localStorage. */
const VIP_VAULT_DB="lhm-vip-vault-v1";
let vipEpoch=0,vipVerifyFlight=null,vipRemembered=false,vipAutoError="";
function vaultOp(mode,operation){
 return new Promise((resolve,reject)=>{
  if(!window.indexedDB||!crypto.subtle){reject(Error("Trình duyệt không hỗ trợ lưu CODE."));return}
  const req=indexedDB.open(VIP_VAULT_DB,1);let settled=false;
  const fail=e=>{if(!settled){settled=true;reject(e||Error("Không mở được kho VIP."))}};
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains("credentials"))req.result.createObjectStore("credentials")};
  req.onerror=()=>fail(req.error);req.onblocked=()=>fail(Error("Kho VIP đang bận."));
  req.onsuccess=()=>{const db=req.result;if(settled){db.close();return}try{
   const tx=db.transaction("credentials",mode),r=operation(tx.objectStore("credentials"));let value;
   r.onsuccess=()=>{value=r.result};r.onerror=()=>fail(r.error);
   tx.oncomplete=()=>{db.close();if(!settled){settled=true;resolve(value)}};
   tx.onabort=()=>{db.close();fail(tx.error)};tx.onerror=()=>fail(tx.error);
  }catch(e){db.close();fail(e)}};
 });
}
async function saveVipCredential(code,phone){
 const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
 const iv=crypto.getRandomValues(new Uint8Array(12)),aad=new TextEncoder().encode(vipDevice());
 const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad},key,new TextEncoder().encode(JSON.stringify({code,phone})));
 await vaultOp("readwrite",store=>store.put({key,iv,cipher},"vip"));vipRemembered=true;
}
async function readVipCredential(){
 const row=await vaultOp("readonly",store=>store.get("vip"));if(!row)return null;
 const d=localStorage.getItem(VIP_DEVICE_KEY);if(!/^[a-f0-9]{64}$/.test(d||""))throw Error("Mã máy cũ không còn. Hãy liên hệ Thầy.");
 const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:row.iv,additionalData:new TextEncoder().encode(d)},row.key,row.cipher);
 const data=JSON.parse(new TextDecoder().decode(plain));if(!/^[a-f0-9]{48}$/i.test(data.code||"")||typeof data.phone!=="string")throw Error("CODE lưu không hợp lệ.");
 vipRemembered=true;return data;
}
async function forgetVipCredential(){await vaultOp("readwrite",store=>store.delete("vip"));vipRemembered=false}
function rememberToken(token){vipToken=token;try{sessionStorage.setItem("lhm-online-vip-token",token)}catch{}}
function clearToken(){vipToken="";try{sessionStorage.removeItem("lhm-online-vip-token")}catch{}}
function setVipState(r){vipName=r.name;vipPhone=r.phone||"";vipDeviceRef=r.deviceRef||"";vipExpires=Number(r.expires)||0;syncVipUI();return r.vip===true&&r.deviceBound===true&&vipExpires>Date.now()}
async function verifyVipInternal(){
 const epoch=vipEpoch;let token=vipToken;
 if(token){try{const r=await vipApi("/api/vip/status",undefined,token);if(epoch!==vipEpoch||token!==vipToken)return false;if(r.vip===true&&r.deviceBound===true&&Number(r.expires)>Date.now())return setVipState(r)}
 catch(e){if(epoch!==vipEpoch||token!==vipToken)return false;if(e.status!==401&&e.status!==403){vipName="";vipExpires=0;vipReview=false;syncVipUI();return false}}
 if(epoch!==vipEpoch)return false;clearToken();vipName="";vipExpires=0;vipReview=false;syncVipUI();
 }
 try{
  const saved=await readVipCredential();if(!saved||epoch!==vipEpoch)return false;
  const r=await vipApi("/api/vip/login",saved,"");
  if(epoch!==vipEpoch)return false;
  if(r.deviceBound!==true||!/^[a-f0-9]{48}$/.test(r.token||""))throw Error("Máy chủ chưa xác thực VIP.");
  rememberToken(r.token);
  const check=await vipApi("/api/vip/status",undefined,r.token);
  if(epoch!==vipEpoch||vipToken!==r.token)return false;
  if(check.vip!==true||check.deviceBound!==true||Number(check.expires)<=Date.now())throw Error("Phiên VIP không hợp lệ.");
  vipAutoError="";return setVipState(check);
 }catch(e){if(epoch!==vipEpoch)return false;clearToken();vipName="";vipExpires=0;vipReview=false;vipAutoError=e.message;syncVipUI();return false}
}
function verifyVip(){if(vipVerifyFlight)return vipVerifyFlight;const p=verifyVipInternal().finally(()=>{if(vipVerifyFlight===p)vipVerifyFlight=null});vipVerifyFlight=p;return p}


/* OS/browser password manager: only save a verified VIP credential, by opt-in. */
function passwordManagerSupported(){return typeof window.PasswordCredential==="function"&&!!navigator.credentials&&typeof navigator.credentials.store==="function"&&typeof navigator.credentials.get==="function"}
async function storeVipInManager(phone,code){
 if(!phone||! /^[a-f0-9]{48}$/i.test(code))return "Cần số điện thoại đã đăng ký và CODE hợp lệ để lưu vào kho mật khẩu.";
 if(!passwordManagerSupported())return "Hãy dùng chức năng tự động điền / lưu mật khẩu của điện thoại. Trình duyệt này không hỗ trợ gọi kho trực tiếp.";
 try{await navigator.credentials.store(new window.PasswordCredential({id:phone,password:code,name:"Lớp Học Thầy Minh"}));return "Đã yêu cầu kho mật khẩu lưu tài khoản. Kiểm tra xác nhận của điện thoại."}
 catch{return "Điện thoại chưa lưu vào kho mật khẩu. Hãy bật tự động điền hoặc lưu thủ công."}
}
async function retrieveVipFromManager(){
 if(!passwordManagerSupported())return {message:"Chạm ô Số điện thoại hoặc CODE rồi chọn mật khẩu đã lưu từ Google Password Manager, Samsung Pass hoặc Mật khẩu trên iPhone."};
 try{const c=await navigator.credentials.get({password:true,mediation:"required"});if(!c)return {message:"Chưa chọn tài khoản trong kho mật khẩu."};if(c.type!=="password"||typeof c.id!=="string"||! /^[a-f0-9]{48}$/i.test(c.password||""))return {message:"Mật khẩu được chọn không phải CODE VIP 48 ký tự."};return {phone:c.id,code:c.password,message:"Đã điền CODE. Nhấn Đăng nhập VIP để máy chủ xác thực đúng máy."}}
 catch{return {message:"Không gọi được kho mật khẩu. Chạm vào ô CODE để chọn tự động điền."}}
}
$("vipRetrieveManager").onclick=async()=>{if(strictExamActive()){$("vipManagerStatus").textContent="Hãy nộp bài trước khi mở kho mật khẩu.";return}const b=$("vipRetrieveManager");if(b.disabled)return;b.disabled=true;try{const r=await retrieveVipFromManager();if(!$("vipLinkDialog").open)return;if(r.code){$("vipPhoneInput").value=r.phone;$("vipCodeInput").value=r.code}$("vipManagerStatus").textContent=r.message;if(!r.code)$("vipPhoneInput").focus()}finally{b.disabled=false}};


let recoveryLink="";
function resetRecoveryUI(){recoveryLink="";$("vipRecoverLink").value="";$("vipRecoverCopy").hidden=true;$("vipRecoverZalo").hidden=true;$("vipRecoverStatus").textContent=""}
async function recoveryRequest(name,phone){
 const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),15000);
 try{
  const response=await fetch(VIP_API+"/api/vip/reset-request",{method:"POST",cache:"no-store",credentials:"omit",signal:ctrl.signal,headers:{"Content-Type":"application/json","X-VIP-Device":vipDevice()},body:JSON.stringify({name,phone})});
  let r;try{r=await response.json()}catch{throw Error("Máy chủ trả về dữ liệu không hợp lệ (HTTP "+response.status+").")}
  if(!response.ok){let message=r.error||"Không tạo được link.";if(response.status===500)message+=" Kiểm tra D1 đã có bảng vip_recovery và trigger V57.";if(response.status===404)message+=" Kiểm tra Worker đã triển khai V57.";throw Error(message+" (HTTP "+response.status+")")}
  const prefix="https://lop-hocthayminh-vip.lienminh102.workers.dev/admin#reset=";
  if(typeof r.link!=="string"||!r.link.startsWith(prefix)||!/^[a-f0-9]{48}$/.test(r.link.slice(prefix.length)))throw Error("Link máy chủ trả về không hợp lệ.");
  return r;
 }catch(e){if(ctrl.signal.aborted)throw Error("Máy chủ không phản hồi sau 15 giây. Kiểm tra mạng và thử lại.");if(e instanceof TypeError)throw Error("Không kết nối được máy chủ VIP. Kiểm tra mạng hoặc thử Chrome/Samsung Internet.");throw e}
 finally{clearTimeout(timeout)}
}
function recoveryStatus(message,bad=false){const s=$("vipRecoverStatus");s.textContent=message;s.classList.toggle("bad",bad);s.hidden=false}
function revealRecovery(){ $("vipRegisterPanel").hidden=true; $("vipRecoverPanel").hidden=false; if(!$("vipRecoverPhone").value)$("vipRecoverPhone").value=$("vipPhoneInput").value; $("vipRecoverCreate").scrollIntoView({block:"center",behavior:"auto"}) }
$("vipRecoverCreate").onclick=async()=>{
 const b=$("vipRecoverCreate");if(b.disabled)return;
 resetRecoveryUI();$("vipRecoverPanel").hidden=false;
 if(strictExamActive()){recoveryStatus("Nộp bài trước khi khôi phục VIP.",true);return}
 b.disabled=true;b.textContent="Đang tạo link…";recoveryStatus("Đang tạo yêu cầu khôi phục…");
 try{
  const name=$("vipRecoverName").value.trim(),phone=$("vipRecoverPhone").value.trim();
  if(!name||!phone)throw Error("Nhập họ tên và số điện thoại đã đăng ký.");
  const r=await recoveryRequest(name,phone);
  recoveryLink=r.link;$("vipRecoverLink").value=r.link;$("vipRecoverCopy").hidden=false;$("vipRecoverZalo").hidden=false;
  recoveryStatus("Đã tạo link. Máy mới: "+r.deviceRef+". Sao chép và gửi Thầy duyệt (24 giờ).");
 }catch(e){recoveryStatus(e.message||"Không tạo được link.",true)}
 finally{b.disabled=false;b.textContent="Tạo link khôi phục thiết bị"}
};
$("vipRecoverCopy").onclick=async()=>{if(!recoveryLink)return;try{await navigator.clipboard.writeText(recoveryLink);$("vipRecoverStatus").textContent="Đã sao chép. Mở Zalo Thầy Minh và dán gửi."}catch{$("vipRecoverLink").focus();$("vipRecoverLink").select();$("vipRecoverStatus").textContent="Hãy sao chép link trong ô."}};
$("vipRecoverZalo").onclick=e=>{if(!recoveryLink||strictExamActive())e.preventDefault()};
$("vipRecoverToggle").onclick=()=>{if($("vipRecoverPanel").hidden)revealRecovery();else $("vipRecoverPanel").hidden=true};$("vipRecoverShortcut").onclick=revealRecovery;

function openVip(){resetRecoveryUI();$("vipRecoverPanel").hidden=true;$("vipManagerStatus").textContent="";$("vipStoreManager").checked=false;$("vipRegisterPanel").hidden=true;clearVipRegisterLink();$("vipRegStatus").textContent="";displayVipMachine();$("vipPhoneInput").value=vipPhone||""; $("vipCodeInput").value="";$("vipLinkStatus").textContent=vipAutoError||"";$("vipHelpMachine").hidden=!/máy khác|thiết bị|trình duyệt/i.test(vipAutoError);$("vipRemember").checked=vipRemembered;syncVipUI();$("vipLinkDialog").showModal();}
$("vipForget").onclick=async()=>{if(!confirm("Xóa CODE đã ghi nhớ trên trình duyệt này?"))return;let token=vipToken;clearVip();try{await forgetVipCredential();$("vipRemember").checked=false;$("vipLinkStatus").textContent="Đã xóa CODE lưu trong website. Nếu đã lưu vào kho mật khẩu điện thoại, hãy xóa riêng ở kho đó."}catch(e){$("vipLinkStatus").textContent=e.message}try{if(token)await vipApi("/api/vip/logout",{},token)}catch{}};
$("vipHome").onclick=openVip;$("vipSlide").onclick=openVip;
$("closeVipLink").onclick=()=>$("vipLinkDialog").close();

let vipRegisterLink="";
function clearVipRegisterLink(){$("vipRegLink").value="";$("vipRegSend").hidden=true;$("vipRegCopy").hidden=true;vipRegisterLink=""}
$("vipRegName").oninput=clearVipRegisterLink;$("vipRegPhone").oninput=clearVipRegisterLink;
$("vipRegisterToggle").onclick=()=>{$("vipRecoverPanel").hidden=true;const p=$("vipRegisterPanel");p.hidden=!p.hidden;if(!p.hidden){$("vipRegName").value=studentInfo?.name||"";$("vipRegPhone").value=$("vipPhoneInput").value;clearVipRegisterLink()}};
$("vipRegCreate").onclick=async()=>{if(strictExamActive()){ $("vipRegStatus").textContent="Hãy nộp bài trước khi đăng ký VIP.";return}const b=$("vipRegCreate");if(b.disabled)return;b.disabled=true;clearVipRegisterLink();$("vipRegStatus").textContent="Đang tạo link máy…";try{const name=$("vipRegName").value.trim(),phone=$("vipRegPhone").value.trim(),r=await vipApi("/api/vip/register",{name,phone},""),prefix="https://lop-hocthayminh-vip.lienminh102.workers.dev/admin#request=";if(typeof r.link!=="string"||!r.link.startsWith(prefix)||!/^[a-f0-9]{48}$/.test(r.link.slice(prefix.length)))throw Error("Link đăng ký không hợp lệ.");vipRegisterLink=r.link;$("vipRegLink").value=r.link;$("vipRegCopy").hidden=false;$("vipRegSend").hidden=false;$("vipRegStatus").textContent="Mã máy "+r.deviceRef+" · Link có hiệu lực 7 ngày. Sao chép và gửi Zalo thầy."; }catch(e){$("vipRegStatus").textContent=e.message}finally{b.disabled=false}};
$("vipRegCopy").onclick=async()=>{if(!vipRegisterLink)return;try{await navigator.clipboard.writeText(vipRegisterLink);$("vipRegStatus").textContent="Đã sao chép link. Nhấn Mở Zalo Thầy Minh rồi dán gửi."}catch{$("vipRegLink").focus();$("vipRegLink").select();$("vipRegStatus").textContent="Hãy sao chép link trong ô rồi mở Zalo."}};
$("vipRegSend").onclick=e=>{if(!vipRegisterLink||strictExamActive()){e.preventDefault();$("vipRegStatus").textContent="Hãy nộp bài trước khi mở Zalo."}};

$("vipLogout").onclick=async()=>{let t=vipToken;clearVip();try{await forgetVipCredential()}catch(e){$("vipLinkStatus").textContent="Chưa xóa được CODE lưu: "+e.message;return}try{await vipApi("/api/vip/logout",{},t)}catch{}$("vipLinkDialog").close()};
$("vipLinkForm").onsubmit=async e=>{e.preventDefault();let b=$("vipLoginSubmit");if(b.disabled)return;b.disabled=true;const epoch=++vipEpoch;vipVerifyFlight=null;$("vipLinkStatus").textContent="Đang xác thực…";try{const code=$("vipCodeInput").value.trim(),phone=$("vipPhoneInput").value.trim(),r=await vipApi("/api/vip/login",{code,phone},"");if(epoch!==vipEpoch)return;if(r.deviceBound!==true||!/^[a-f0-9]{48}$/.test(r.token||""))throw Error("Máy chủ chưa bật khóa thiết bị VIP.");rememberToken(r.token);const check=await vipApi("/api/vip/status",undefined,r.token);if(epoch!==vipEpoch||vipToken!==r.token)return;if(check.vip!==true||check.deviceBound!==true||Number(check.expires)<=Date.now())throw Error("Chưa xác thực được phiên VIP");setVipState(check);let warning="";try{if($("vipRemember").checked)await saveVipCredential(code,phone);else await forgetVipCredential()}catch(e){warning="Đã đăng nhập nhưng chưa lưu CODE được. "+e.message}if(epoch!==vipEpoch){try{await forgetVipCredential()}catch{}return}vipAutoError="";if($("vipStoreManager").checked){const note=await storeVipInManager(check.phone||phone,code);if(epoch!==vipEpoch)return;$("vipManagerStatus").textContent=note;$("vipCodeInput").value="";$("vipLinkStatus").textContent=warning||"Đã đăng nhập VIP. Có thể đóng cửa sổ.";return}$("vipCodeInput").value="";if(warning){$("vipLinkStatus").textContent=warning;return}$("vipLinkDialog").close();if(submitted)summary();else{$("feedback").replaceChildren();updateReviewButtons()}}catch(e){if(epoch===vipEpoch){$("vipLinkStatus").textContent=e.message;$("vipHelpMachine").hidden=!/máy khác|thiết bị|trình duyệt/i.test(e.message);if(!$("vipHelpMachine").hidden){$("vipRecoverPanel").hidden=false;$("vipRecoverPhone").value=$("vipPhoneInput").value}}}finally{b.disabled=false}};
// ADMIN secret stays in memory; GitHub writes require native GitHub permissions.
let editorAdminSecret="",editorAdminUntil=0,editContext=null,adminGeneration=0;
const canEdit=()=>!student&&!!editorAdminSecret&&Date.now()<editorAdminUntil;
function refreshAdminUI(){const on=canEdit();refreshGithubBankLinks();refreshVideoButtons();$("adminHome").textContent=on?"ADMIN · Đã đăng nhập":"ADMIN · Đăng nhập";$("adminSlide").textContent=on?"ADMIN":"ADMIN · Đăng nhập";$("adminSlide").hidden=student;$("adminLogout").hidden=!on;$("editLatex").hidden=!on||!queue[pos]?.fileId;document.body.classList.toggle("adminEditing",on);for(const b of document.querySelectorAll(".adminEditCard"))b.hidden=!on}
function clearEditorAdmin(){if($("acAdminDialog")?.open)$("acAdminDialog").close();if($("acCreated")){$("acCreated").replaceChildren();$("acCreated").hidden=true}adminGeneration++;editorAdminSecret="";editorAdminUntil=0;editContext=null;$("editText").value="";$("adminPassword").value="";if($("latexEditor").open)$("latexEditor").close();if($("videoPromptDialog")?.open)$("videoPromptDialog").close();if($("videoPromptText"))$("videoPromptText").value="";refreshAdminUI()}
function openAdminLogin(){if(student)return;if(editorAdminSecret&&!canEdit())clearEditorAdmin();$("adminPassword").value="";$("adminStatus").textContent=canEdit()?"ADMIN đang hoạt động trong tab này.":"Dùng khóa ADMIN_SECRET đã đặt tại Cloudflare.";$("adminLoginDialog").showModal()}
$("adminHome").onclick=openAdminLogin;$("adminSlide").onclick=openAdminLogin;$("closeAdminLogin").onclick=()=>$("adminLoginDialog").close();
$("adminLogout").onclick=()=>{clearEditorAdmin();$("adminLoginDialog").close()};
$("adminLoginForm").onsubmit=async e=>{e.preventDefault();if(student)return;const b=$("adminLoginSubmit"),secret=$("adminPassword").value;if(b.disabled)return;b.disabled=true;$("adminStatus").textContent="Đang xác thực…";const g=++adminGeneration;try{const r=await vipApi("/api/admin/list",undefined,secret);if(!Array.isArray(r.codes))throw Error("Phản hồi ADMIN không hợp lệ");if(g!==adminGeneration||student)return;editorAdminSecret=secret;editorAdminUntil=Date.now()+30*60000;$("adminPassword").value="";$("adminLoginDialog").close();refreshAdminUI()}catch(e){if(g===adminGeneration)$("adminStatus").textContent=e.message}finally{b.disabled=false}};
async function verifyEditorAdmin(){if(!canEdit()){clearEditorAdmin();openAdminLogin();return false}const secret=editorAdminSecret,g=adminGeneration;try{const r=await vipApi("/api/admin/list",undefined,secret);if(g!==adminGeneration||!canEdit())return false;if(!Array.isArray(r.codes))throw Error("Chưa xác thực ADMIN");editorAdminUntil=Date.now()+30*60000;return true}catch(e){if(g===adminGeneration){clearEditorAdmin();error(e.message)}return false}}
/* V82: teacher navigation to the authoritative GitHub source. */
function refreshGithubBankLinks(){
 const box=$("adminGithubBank"),file=$("adminGithubFile"),folder=$("adminGithubFolder");
 if(!box||!file||!folder)return;
 const allowed=canEdit()&&!isSharedRoute();
 box.hidden=!allowed;file.hidden=true;folder.hidden=true;
 file.removeAttribute("href");folder.removeAttribute("href");
 if(!allowed||!active)return;
 try{const path=encodedSourcePath(active),base="https://github.com/pythonminh/luyen-de-vat-ly/";
 file.href=base+"blob/main/"+path;folder.href=base+"tree/main/"+path.slice(0,path.lastIndexOf("/"));
 file.hidden=false;folder.hidden=false;
 }catch{}
}
function encodedSourcePath(f){if(typeof f.path!=="string"||!f.path.startsWith("ngan-hang/")||!f.path.endsWith(".tex")||f.path.split("/").some(p=>!p||p===".."||p==="."))throw Error("Đường dẫn tệp không hợp lệ");return f.path.split("/").map(encodeURIComponent).join("/")}
function locateOriginal(raw,original){const norm=s=>s.replace(/\r\n/g,"\n");const source=norm(raw),block=norm(original.raw);const first=source.indexOf(block);if(first<0||source.indexOf(block,first+block.length)>=0)return null;const matches=C.parse(source).filter(q=>q.raw===block);if(matches.length!==1)return null;return matches[0]}
function githubSourceURL(path,ref="main"){return "https://github.com/pythonminh/luyen-de-vat-ly/blob/"+ref+"/"+path}
async function editQuestionOnline(q){
 if(student||!q||!await verifyEditorAdmin())return;const f=files.get(q.fileId);if(!f){error("Không có tệp LaTeX gốc.");return}const g=adminGeneration;
 try{const path=encodedSourcePath(f),data=await getFile(f),original=data.rows.find(x=>x.id===q.id);if(!original||!Number.isInteger(original.sourceStart)||data.raw.slice(original.sourceStart,original.sourceEnd)!==original.raw)throw Error("Không xác định được khối LaTeX gốc.");
 if(g!==adminGeneration||!canEdit())return;
 editContext={f,path,original,current:null};$("editPath").textContent=f.path;$("editLocation").textContent=(original.sourceId||"Câu "+original.id)+" · Dòng bản đã xuất bản "+original.lineStart+"–"+original.lineEnd+(q.variant!==undefined?" · Sửa câu gốc, không phải biến thể.":"");
 $("editText").value=original.raw;$("originalDraftBackup").textContent=original.raw;$("editText").disabled=false;$("editSnapshot").href=githubSourceURL(path,f.sourceCommit||manifest.sourceCommit||"main")+"#L"+original.lineStart+"-L"+original.lineEnd;
 $("editGithub").hidden=true;$("editCurrent").hidden=true;$("copyEdit").disabled=true;$("checkEdit").disabled=true;$("editStatus").textContent="Đang đối chiếu tệp hiện tại trên GitHub main…";$("latexEditor").showModal();
 try{const r=await fetch("https://raw.githubusercontent.com/pythonminh/luyen-de-vat-ly/main/"+path,{cache:"no-store",...(typeof AbortSignal.timeout==="function"?{signal:AbortSignal.timeout(12000)}:{})});if(!r.ok)throw Error("Không đọc được tệp main (HTTP "+r.status+")");const raw=await r.text();if(g!==adminGeneration||!canEdit()||editContext?.original!==original)return;const current=locateOriginal(raw,original);if(!current)throw Error("Câu đã thay đổi, bị gộp hoặc trùng trên main. Bấm Cập nhật code để đối chiếu từng khối nguồn hiện tại; không ghi đè tự động.");
 editContext.current=current;$("editLocation").textContent=(current.sourceId||"Câu "+current.id)+" · Dòng "+current.lineStart+"–"+current.lineEnd+" trên main";$("editCurrent").href=githubSourceURL(path)+"#L"+current.lineStart+"-L"+current.lineEnd;$("editCurrent").hidden=false;$("editGithub").href="https://github.com/pythonminh/luyen-de-vat-ly/edit/main/"+path;$("editGithub").hidden=false;$("copyEdit").disabled=false;$("checkEdit").disabled=false;$("editStatus").textContent="Đã đối chiếu đúng câu trên main. Mở GitHub để sửa và Commit changes. Không tự ghi đè tệp.";
 }catch(e){if(g!==adminGeneration||editContext?.original!==original)return;$("editStatus").textContent=e.message;$("editCurrent").href=githubSourceURL(path);$("editCurrent").hidden=false}
 }catch(e){error(e.message)}
}
function validateOnlineDraft(){if(!canEdit()||!editContext?.current)throw Error("Chưa xác minh vị trí câu hoặc quyền ADMIN.");const text=$("editText").value.trim(),parsed=C.parse(text);if(parsed.length!==1||parsed[0].raw.trim()!==text)throw Error("Chỉ nhập đúng một khối ex hoặc bt.");const q=parsed[0];if(q.kind!==editContext.original.kind)throw Error("Không được đổi loại câu ở trình sửa này.");if(q.kind!=="TL"&&!q.gradable)throw Error("Cấu trúc đáp án chưa hợp lệ.");if(!q.solution.trim())throw Error("Thiếu lời giải.");if(q.issues.some(x=>/Thiếu|Nhiều lệnh|thiếu dấu/.test(x)))throw Error(q.issues.join(" · "));return {q,text}}
$("closeEditor").onclick=()=>$("latexEditor").close();
$("latexEditor").addEventListener("close",()=>{editContext=null;$("editText").value=""});
$("checkEdit").onclick=()=>{try{const {q}=validateOnlineDraft();$("editStatus").textContent="Cấu trúc hợp lệ"+(q.gradable?" · Đáp án: "+C.answer(q):"")+". Chưa biên dịch TeX hay kiểm tra nội dung vật lí/toán."}catch(e){$("editStatus").textContent=e.message}};
$("copyEdit").onclick=async()=>{try{const {text}=validateOnlineDraft();await navigator.clipboard.writeText(text);$("editStatus").textContent="Đã sao chép câu đã sửa. Dán thay đúng khối trong GitHub và kiểm tra diff trước khi commit."}catch(e){$("editStatus").textContent=e.message}};
$("editLatex").onclick=()=>openAdminQuestion(queue[pos],"question");
$("legacyCode").onclick=async()=>{if(student||!editContext||!await verifyEditorAdmin())return;const c=editContext;if(!c)return;if(directEdit?.selected){try{fallbackEditorDraft()}catch(e){directStatus(e.message)}return}try{rememberBankReturn(c.original);sessionStorage.setItem("lhm-code-draft-v1",JSON.stringify({path:c.f.path,original:c.original.raw,draft:$("editText").value,sourceId:c.original.sourceId||"",index:c.original.id,fileId:c.f.id}));location.assign(new URL("code-editor-v67.html",location.href).href)}catch(e){$("editStatus").textContent="Không mở được trình cập nhật: "+e.message}};


function reviewLocked(){if(acId){acReviewLocked();return}const f=$("feedback");f.replaceChildren();f.className="noticePanel";const examLocked=!!vipName&&examMode&&reviewMode==="exam"&&!submitted;el("strong",examLocked?"Chế độ kiểm tra":"🔒 Chỉ dành cho học viên VIP",f);el("p",examLocked?"VIP được xem đáp án và lời giải sau khi nộp.":"Nhập mã VIP thầy Minh cấp để mở chức năng này. Zalo 0946111107.",f);if(!examLocked)el("button","Nhập mã VIP",f).onclick=openVip;f.scrollIntoView({block:"nearest",behavior:"smooth"})}
function hasValidVip(){return !!vipName&&vipExpires>Date.now()}
function canViewFinished(){return submitted&&(acId?acGranted&&!examLock:vipReview&&hasValidVip())}
function allowReview(){if(student&&acId)return submitted&&acGranted&&!examLock;return (!student&&!isSharedRoute()&&canEdit())||hasValidVip()&&(submitted?canViewFinished():!examLock&&!pendingViolation&&!isQuestionLocked()&&(!examMode||reviewMode==="practice"))}
function addFinishedReview(box){if(student&&acId){acFinished(box);return}const b=el("button","Xem lại từng câu (VIP)",box);b.onclick=async()=>{if(!await verifyVip()){openVip();return}if(!submitted)return;vipReview=true;document.body.classList.remove("publicFinished","examLocked");document.body.classList.add("submitted");$("guestScore").hidden=true;pos=navigationOrder(queue)[0]??0;show()};if(!hasValidVip())el("button","Nhập mã VIP",box).onclick=openVip;}
async function authorizeReview(){if(student&&acId){if(!allowReview()){reviewLocked();return false}try{return await acVerify(acCode)}catch(e){acGranted=false;acCode="";summary();alert(e.message);return false}}if(!student&&!isSharedRoute()&&canEdit())return true;if(!allowReview()){reviewLocked();return false}if(!await verifyVip()){reviewLocked();return false}return allowReview()}
function updateReviewButtons(){if(!submitted&&(isQuestionLocked()||pendingViolation)){for(const id of ["check","solution","reveal"])$(id).hidden=true;return}const allowed=allowReview();for(const [id,label] of [["check","Kiểm tra đáp án"],["solution","Xem lời giải"]]){let b=$(id);b.hidden=false;b.classList.toggle("reviewLocked",!allowed);b.textContent=(allowed?"":"🔒 ")+label;b.title=allowed?label:acId?"Nhập mã xem đáp án sau khi nộp":"Xem điều kiện mở khóa VIP";b.setAttribute("aria-label",b.textContent)}$("reveal").hidden=!allowed;$("check").disabled=allowed&&!!queue[pos]&&!queue[pos].gradable;}
async function reveal(withSolution){
 const current=queue[pos];if(!current||!await authorizeReview()||current!==queue[pos])return;let q=current;let mode=withSolution?"solution":"answer",f=$("feedback");
 if(revealedMode===mode){f.replaceChildren();f.className="";revealedMode="";$("solution").textContent="Xem lời giải";$("reveal").textContent="Đáp án";clearMarks();if(checkedState[key(q)]!==undefined)mark(q,false);return}
 f.replaceChildren();f.className="solutionPanel";revealedMode=mode;
 $("solution").textContent=withSolution?"Ẩn lời giải":"Xem lời giải";$("reveal").textContent=withSolution?"Đáp án":"Ẩn đáp án";
 if(q.gradable){el("strong","Đáp án nguồn: "+C.answer(q),f).className="answerHeading";mark(q,true)}else if(q.kind!=="TL")el("strong","Chưa có đáp án chấm tự động",f);
 if(withSolution){el("h3","LỜI GIẢI CHI TIẾT",f);let d=el("div",undefined,f);render(q.solution||"Chưa có lời giải trong nguồn.",d,{...files.get(q.fileId),solutionFigure:q.teacherDraft?undefined:manifest?.solutionFigures?.[key(q)]});for(const im of d.querySelectorAll("img"))im.onclick=()=>openMedia(im)}
 shown=true;typeset([f]);f.scrollIntoView({block:"nearest",behavior:"smooth"})
}
$("check").onclick=async()=>{let q=queue[pos];if(!q||!await authorizeReview()||q!==queue[pos])return;let a=answers[key(q)],f=$("feedback");if(a===undefined||a===""||(q.kind==="DS"&&Object.keys(a).length!==4)){f.className="noticePanel";f.textContent="Hãy trả lời đầy đủ trước khi kiểm tra.";return}
 let s=C.score(q,a);checkedState[key(q)]=s;revealedMode="";$("solution").textContent="Xem lời giải";$("reveal").textContent="Đáp án";mark(q,false);f.className=s===1?"resultPanel good":s===0?"resultPanel bad":"resultPanel partial";f.textContent=s===null?"Tự đối chiếu":s===1?"✓ Chính xác!":s===0?"✕ Chưa đúng.":"Đúng một phần · "+String(s).replace(".",",");f.scrollIntoView({block:"nearest",behavior:"smooth"})};
$("reveal").onclick=()=>reveal(false);$("solution").onclick=()=>allowReview()?reveal(true):reviewLocked();$("prev").onclick=()=>moveQuestion(-1);$("next").onclick=()=>moveQuestion(1);

$("variant").onclick=()=>{if(!queue[pos]||queue[pos].teacherDraft)return;let q=C.variant(queue[pos],Math.floor(Math.random()*100000));if(!q)return;queue[pos]=q;show()};
$("full").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{error("Dùng F11 để toàn màn hình.")}};
$("back").onclick=bankMode;$("home").onclick=()=>{if(student)location.href=location.pathname;else{bankMode();if(matchMedia("(max-width:960px)").matches)setBankDrawer(true)}};
let projectionOwnFullscreen=false,projectionEntering=false,focusTimer=null;
function updateFocusBar(){const now=Date.now();$("focusReal").textContent=new Date(now).toLocaleTimeString("vi-VN",{hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"});$("focusElapsed").textContent=C.formatTime(startedAt?Math.max(0,Math.floor(((finishedAt||now)-startedAt)/1000)):0);$("focusRemainBox").hidden=!examMode||!deadline;$("focusRemain").textContent=C.formatTime(deadline?C.remaining(deadline,finishedAt||now):0);$("focusRemainBox").classList.toggle("urgent",examMode&&deadline>0&&!submitted&&C.remaining(deadline,now)<=60);$("focusCount").textContent=$("slideCounter").textContent;$("focusPrev").disabled=$("prev").disabled;$("focusNext").disabled=$("next").disabled}
$("focusPrev").onclick=()=>moveQuestion(-1);$("focusNext").onclick=()=>moveQuestion(1);$("focusPen").onclick=()=> $("pen").click();
function projectionActive(){return document.body.classList.contains("focusProjection")}
function leaveProjection(){
 if(!projectionActive())return;
 document.body.classList.remove("focusProjection");$("focusExit").hidden=true;$("focusBar").hidden=true;if(focusTimer!==null){clearInterval(focusTimer);focusTimer=null}closeInk();
 $("focusProjection").setAttribute("aria-pressed","false");
 if(projectionOwnFullscreen&&document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
 projectionOwnFullscreen=false;projectionEntering=false;
}
async function enterProjection(){
 if($("presentView").hidden||!queue.length||document.body.classList.contains("publicFinished"))return;
 closeMobileTools();closeInk();$("shareBox").hidden=true;
 document.body.classList.add("focusProjection");$("focusExit").hidden=false;$("focusBar").hidden=false;updateFocusBar();if(focusTimer!==null)clearInterval(focusTimer);focusTimer=setInterval(updateFocusBar,500);$("focusProjection").setAttribute("aria-pressed","true");
 projectionEntering=true;
 if(!document.fullscreenElement&&document.documentElement.requestFullscreen){try{await document.documentElement.requestFullscreen();if(projectionActive())projectionOwnFullscreen=true;else if(document.fullscreenElement&&document.exitFullscreen)await document.exitFullscreen()}catch{}}
 projectionEntering=false;
}
$("focusProjection").onclick=()=>projectionActive()?leaveProjection():enterProjection();
$("focusExit").onclick=leaveProjection;
document.addEventListener("fullscreenchange",()=>{if(projectionActive()&&!projectionEntering&&projectionOwnFullscreen&&!document.fullscreenElement)leaveProjection()});
document.addEventListener("keydown",e=>{
 if(!projectionActive()||e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]")||!$("inkLayer").hidden)return;
 if(e.key==="Escape"){e.preventDefault();leaveProjection();return}
 if(e.target.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName)&&e.target.type!=="radio")return;
 if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();moveQuestion(e.key==="ArrowRight"?1:-1);return}
 if(e.key==="+"||e.key==="="||e.key==="-"){e.preventDefault();zoomText(e.key==="-"?-.1:.1);return}
 if(e.code==="Space"&&!["BUTTON","A"].includes(e.target.tagName)){e.preventDefault();if(allowReview())reveal(false);else reviewLocked();return}
 if(/^[a-d]$/i.test(e.key)&&queue[pos]?.kind==="TN"){const input=$("question").querySelectorAll(".option input")[e.key.toLowerCase().charCodeAt(0)-97];if(input&&!input.disabled){e.preventDefault();input.click()}}
});

document.addEventListener("keydown",e=>{if(projectionActive()||student||$("presentView").hidden||!$("inkLayer").hidden||$("tocDialog").open||$("mediaDialog").open||["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName))return;if(e.key==="ArrowRight")$("next").click();if(e.key==="ArrowLeft")$("prev").click();if(e.key==="Escape"&&!document.fullscreenElement)bankMode()});
function shortAlias(id){return id==="pilot"?"p":id.slice(0,8)+id.slice(-4)}
function resolveAlias(alias){
 if(alias==="p"||alias==="pilot")return "pilot";
 if(/^[a-f0-9]{16}-[a-f0-9]{8}$/.test(alias)){if(!files.has(alias))throw Error("Tệp đề không còn trong ngân hàng.");return alias}
 if(!/^[a-f0-9]{12}$/.test(alias))throw Error("Mã tệp không hợp lệ.");
 const found=[...files.keys()].filter(id=>shortAlias(id)===alias);
 if(found.length!==1)throw Error("Mã tệp không còn duy nhất. Hãy xin lại link từ giáo viên.");
 return found[0]
}
function aliasFor(id){if(id==="pilot")return "p";const alias=shortAlias(id);return [...files.keys()].filter(x=>shortAlias(x)===alias).length===1?alias:id}
function shortenExam(token){const parts=token.split("~");if(parts.length!==3||parts[0]!=="v2")throw Error("Mã đề không hợp lệ.");return parts[1].split(",").map(aliasFor).join(",")+"~"+parts[2]}
function expandExam(token){const parts=token.split("~");if(parts.length!==2)throw Error("Mã đề rút gọn không hợp lệ.");const dict=parts[0].split(",");if(dict.length>500)throw Error("Mã đề quá lớn.");return "v2~"+dict.map(resolveAlias).join(",")+"~"+parts[1]}
function decodeShortQuestion(code){const p=code.split(".");if(p.length<2||p.length>3)throw Error("Mã câu không hợp lệ.");const f=resolveAlias(p[0]),id=p[1],v=p[2];if(!(/^[1-9]\d{0,5}$/.test(id)||/^L12C2B9-[\w-]+$/.test(id))||(v!==undefined&&!/^\d{1,5}$/.test(v)))throw Error("Mã câu không hợp lệ.");return {file:f==="pilot"?null:f,id,lesson:f==="pilot"?"boyle-khoi12":null,v:v??null}}
function link(q){let u=new URL("cau-v59.html",location.href);u.search=new URLSearchParams({c:aliasFor(q.fileId||"pilot")+"."+q.id+(q.variant!==undefined?"."+q.variant:"")}).toString();u.hash="";return u.href}
function lessonShareName(qs){let labels=[...new Set(qs.map(q=>{let f=files.get(q.fileId);return f?[f.subject,f.grade.replace(/^Lớp\s*/i,""),displayLesson(f)].join(" · "):"Bài tập luyện tập"}))];return labels.length===1?labels[0]:"Bài tập tổng hợp"}
function questionExcerpt(q){
 let s=C.clean(String(q.text||"")),out="";
 function plain(s,depth=0){
  if(depth>8)return "";let t="";
  for(let i=0;i<s.length;){
   if(s[i]!=="\\"){t+=s[i++];continue}
   let m=/^\\([A-Za-z]+|.)/.exec(s.slice(i));if(!m){i++;continue}
   let cmd=m[1],end=i+m[0].length,opt=C.group(s,end,"[","]");if(opt)end=opt.end;let g=C.group(s,end);
   if(["loigiai","choice","choiceTF","shortans","True"].includes(cmd))break;
   if(cmd==="begin"&&g){let env=g.value,stop="\\end{"+env+"}",j=s.indexOf(stop,g.end);if(j<0)break;if(["center","flushleft","flushright"].includes(env))t+=" "+plain(s.slice(g.end,j),depth+1)+" ";else t+=" … ";i=j+stop.length;continue}
   if(cmd==="immini"&&g){let b=C.group(s,g.end);t+=plain(g.value,depth+1);i=b?b.end:g.end;continue}
   if(["dangbt","nguon","label","includegraphics","color","vspace","hspace"].includes(cmd)&&g){i=g.end;continue}
   if(["text","mathrm","textbf","textit","emph","underline","mathbf","mathit","operatorname"].includes(cmd)&&g){t+=plain(g.value,depth+1);i=g.end;continue}
   if(cmd==="textcolor"&&g){let b=C.group(s,g.end);if(b){t+=plain(b.value,depth+1);i=b.end;continue}}
   if(["frac","dfrac","tfrac"].includes(cmd)&&g){let b=C.group(s,g.end);if(b){t+="("+plain(g.value,depth+1)+")/("+plain(b.value,depth+1)+")";i=b.end;continue}}
   if(cmd==="sqrt"&&g){t+="√("+plain(g.value,depth+1)+")";i=g.end;continue}
   const symbols={lambda:"λ",pi:"π",Delta:"Δ",alpha:"α",beta:"β",omega:"ω",mu:"μ",rho:"ρ",theta:"θ",cdot:"·",times:"×",div:"÷",approx:"≈",le:"≤",ge:"≥",circ:"°",ell:"l",pm:"±",infty:"∞","%":"%","_":"_","&":"&"};
   if(Object.hasOwn(symbols,cmd))t+=symbols[cmd];else if(["newline","linebreak","par","\\",",",";","quad","qquad"," "].includes(cmd))t+=" ";else if(g){t+=plain(g.value,depth+1);i=g.end;continue}
   i=end;
  }return t
 }
 out=plain(s).replace(/\^\s*\{?°\}?/g,"°").replace(/\^\{2\}/g,"²").replace(/\^\{3\}/g,"³").replace(/[\${}]/g,"").replace(/~/g," ").replace(/\s+/g," ").trim();
 if(!out)return "Mở link để xem nội dung và hình minh họa.";
 const chars=Array.from(out);if(chars.length>180){let short=chars.slice(0,180).join(""),cut=short.lastIndexOf(" ");out=(cut>130?short.slice(0,cut):short)+"…"}
 return out;
}
function questionShareTitle(q){return lessonShareName([q])+" · Câu "+(q.sourceId||q.id)}
function questionShareMessage(q){return shareText(link(q),questionShareTitle(q),labelType(q.kind),questionExcerpt(q))}

function shareText(url,title,detail,excerpt=""){return "📚 LỚP HỌC THẦY MINH\n"+title+(detail?"\n"+detail:"")+(excerpt?"\n\n"+excerpt:"")+"\n\n🔗 "+url}

async function quickCopyQuestion(q,b){const url=questionShareMessage(q);try{await navigator.clipboard.writeText(url);b.textContent="✓ Đã sao chép";setTimeout(()=>{b.textContent="Sao chép link"},1800)}catch{window.prompt("Sao chép nội dung và link câu này:",url)}}
function sharePanel(url,title,msg,detail="",excerpt=""){if($("acCreated")){$("acCreated").replaceChildren();$("acCreated").hidden=true}
 $("shareTitle").textContent=title;$("shareMessage").value=shareText(url,title,detail,excerpt);$("shareBox").hidden=false;$("shareUrl").value=url;$("openStudent").href=url;$("shareStatus").textContent=msg;
 let target=$("qr");target.replaceChildren();
 try{if(window.QRCode&&new TextEncoder().encode(url).length<=2400)new window.QRCode(target,{text:url,width:url.length>700?560:300,height:url.length>700?560:300,correctLevel:window.QRCode.CorrectLevel.L});else el("p","Link dài hoặc không tải được bộ tạo QR. Hãy sao chép link gửi Zalo.",target)}catch{el("p","Không tạo được QR; sử dụng link.",target)}
 $("shareBox").scrollIntoView({block:"start",behavior:"smooth"});
}
function share(){let q=queue[pos];if(!q)return;if(q.teacherDraft){error("Lưu và đồng bộ GitHub trước khi gửi bản mới.");return}sharePanel(link(q),questionShareTitle(q),"Học sinh mở đúng câu và số liệu đang chiếu.",labelType(q.kind),questionExcerpt(q))}
function shareExam(){
 if(queue.some(q=>q.teacherDraft)){error("Cần lưu và đồng bộ bản nháp trước khi giao đề.");return}
 try{C.encodeExam(queue);$("examSettingsCount").textContent=queue.length+" câu · Giữ nguyên thứ tự và số liệu";$("examTitle").value=lessonShareName(queue).slice(0,100);$("examMinutes").value=queue.some(q=>files.get(q.fileId)?.subject==="Toán")?90:45;$("onlineReviewMode").value="exam";acSettings();$("examSettings").showModal()}
 catch(e){error(e.message);alert(e.message)}
}
$("cancelSettings").onclick=()=>{window.LHMStudioShuffle=null;$("examSettings").close()};
$("examForm").onsubmit=async e=>{e.preventDefault();const submit=$("examForm").querySelector('button[type="submit"]');if(submit.disabled)return;submit.disabled=true;try{
 if(queue.some(q=>q.teacherDraft))throw Error("Cần lưu và đồng bộ bản nháp trước khi giao đề.");let token=C.encodeExam(queue),u=new URL("b-v59-codes.html",location.href),m=Number($("examMinutes").value),title=$("examTitle").value.trim()||"Bài luyện tập";if(!Number.isInteger(m)||m<1||m>180)throw Error("Thời gian phải từ 1 đến 180 phút.");u.search="";u.hash="d="+shortenExam(token)+"&"+new URLSearchParams({m:String(m),t:title,r:$("onlineReviewMode").value==="practice"?"p":"e",...(window.LHMStudioShuffle?.questions?{sq:"1"}:{}),...(window.LHMStudioShuffle?.options?{sa:"1"}:{})}).toString();
 let exam=null;if($("acEnable").checked){if(!await verifyEditorAdmin())throw Error("Cần đăng nhập ADMIN.");const r=await acApi("/api/admin/create",{title,link:u.href},true);exam=r.exam;if(!exam?.link||!/^\d{6}$/.test(exam.code))throw Error("Worker chưa trả về mã hợp lệ.");u=new URL(exam.link)}
 window.LHMStudioShuffle=null;$("examSettings").close();sharePanel(u.href,title,exam?"Sau khi nộp bài, nhập mã giáo viên cấp để xem đáp án.":"Hết giờ tự nộp. Khách chỉ xem tổng điểm.",queue.length+" câu · "+m+" phút · "+($("onlineReviewMode").value==="practice"?"Luyện tập":"Kiểm tra"));if(exam)acShowCreated(exam)
 }catch(e){alert(e.message)}finally{submit.disabled=false}};
$("closeShare").onclick=()=>{$("shareBox").hidden=true;$("slideScroll").scrollTop=0};$("shareBackBank").onclick=bankMode;$("quickCopySlide").onclick=()=>{if(queue[pos]?.teacherDraft){error("Cần lưu và đồng bộ trước khi gửi link.");return}if(queue[pos])quickCopyQuestion(queue[pos],$("quickCopySlide"))};$("share").onclick=share;$("shareExam").onclick=shareExam;
$("copyMessage").onclick=async()=>{try{await navigator.clipboard.writeText($("shareMessage").value);$("shareStatus").textContent="Đã sao chép tên bài và link gửi Zalo."}catch{$("shareMessage").focus();$("shareMessage").select();$("shareStatus").textContent="Nhấn Ctrl+C để sao chép tin nhắn."}};
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("shareUrl").value);$("shareStatus").textContent="Đã sao chép link."}catch{$("shareUrl").focus();$("shareUrl").select();$("shareStatus").textContent="Nhấn Ctrl+C hoặc giữ để sao chép."}};
function examStorageKey(){return examMode?"lhm-exam-v2:"+examToken+"|"+duration+"|"+examTitle+(reviewMode==="practice"?"|practice":""):"lhm-single-v1:"+examToken}
function examDeviceLockKey(){return "lhm-exam-device-lock-v1:"+examToken}
function readDeviceLock(){try{const x=JSON.parse(localStorage.getItem(examDeviceLockKey())||"null");return x&&x.lock&&typeof x.lock.reason==="string"&&Number.isFinite(x.lock.at)?x:null}catch{return null}}
function saveDeviceLock(){try{localStorage.setItem(examDeviceLockKey(),JSON.stringify({lock:examLock,studentInfo,startedAt,answers,violations}))}catch{}}
function saveExam(){if(!student||!examToken)return;try{localStorage.setItem(examStorageKey(),JSON.stringify({answers,submitted,pos,startedAt,deadline,finishedAt,studentInfo,examLock,violations,pendingViolation}))}catch{}}
function violationKey(){return "lhm-violations-v1:"+examToken}

function retryHistoryKey(){return "lhm-retry-history-v1:"+examToken}
function readRetryHistory(){
 try{const h=JSON.parse(localStorage.getItem(retryHistoryKey())||"null");if(h&&Number.isSafeInteger(h.count)&&h.count>=0&&Array.isArray(h.entries))return h}catch{}
 return {count:0,entries:[]}
}
function archiveLockedAttempt(){
 if(!student||!examToken||!examLock||!submitted)throw Error("Chỉ được làm lại bài đã khóa.");
 const h=readRetryHistory(),last=h.entries[h.entries.length-1];
 if(!last||last.startedAt!==startedAt||last.lock?.at!==examLock.at){
  h.count++;h.entries.push({startedAt,finishedAt:examLock.at,lock:examLock,studentInfo:{...studentInfo},answers,violations});
  h.entries=h.entries.slice(-20);
 }
 const keys=[examStorageKey(),examDeviceLockKey(),violationKey()];
 const backup=keys.map(k=>[k,localStorage.getItem(k)]);
 const encoded=JSON.stringify(h);
 localStorage.setItem(retryHistoryKey(),encoded);
 if(localStorage.getItem(retryHistoryKey())!==encoded)throw Error("Không lưu được lịch sử lượt cũ.");
 try{for(const k of keys)localStorage.removeItem(k);if(keys.some(k=>localStorage.getItem(k)!==null))throw Error("Không xóa được trạng thái cũ.")}
 catch(e){for(const [k,v] of backup)try{if(v!==null)localStorage.setItem(k,v);else localStorage.removeItem(k)}catch{}throw e}
 return h.count;
}
function prefillRetryStudent(){
 const last=readRetryHistory().entries.at(-1);
 if(last?.studentInfo){$("studentName").value=String(last.studentInfo.name||"").slice(0,100);$("studentClass").value=String(last.studentInfo.cls||"").slice(0,40)}
}
function addRetryLocked(box){
 const btn=el("button","↻ Làm lại từ đầu",box);btn.type="button";btn.className="retryLocked";
 const note=el("p","Lượt cũ bị khóa được lưu trên thiết bị. Lượt mới sẽ bắt đầu từ câu 1.",box);note.className="retryNote";
 btn.onclick=()=>{
  if(!student||!examLock||!submitted)return;
  if(!window.confirm("Làm lại từ đầu? Toàn bộ đáp án của lượt hiện tại sẽ được xóa khỏi lượt mới, thời gian và cảnh báo được đặt lại. Lịch sử bị khóa vẫn được lưu."))return;
  btn.disabled=true;
  try{archiveLockedAttempt();stopClock();location.reload()}
  catch(e){note.textContent="Chưa thể làm lại: "+e.message;btn.disabled=false}
 };
}

function isQuestionLocked(index=pos){return student&&violations.some(v=>v.index===index)}
function validViolations(v){return Array.isArray(v)?v.filter(x=>x&&Number.isInteger(x.index)&&x.index>=0&&x.index<queue.length&&typeof x.reason==="string"&&Number.isFinite(x.at)).slice(0,3):[]}
function saveViolations(){try{localStorage.setItem(violationKey(),JSON.stringify({violations,pending:pendingViolation,startedAt,deadline,studentInfo,pos,answers}))}catch{}}
function restoreViolations(){try{const v=JSON.parse(localStorage.getItem(violationKey())||"null");if(!v)return;violations=validViolations(v.violations);pendingViolation=!!v.pending;if(!startedAt&&v.startedAt){startedAt=Number(v.startedAt);deadline=startedAt+duration*60000;studentInfo=v.studentInfo||studentInfo;pos=Number.isInteger(v.pos)&&v.pos>=0&&v.pos<queue.length?v.pos:pos;answers=v.answers||answers}for(const x of violations){const k=key(queue[x.index]);if(x.answer===undefined)delete answers[k];else answers[k]=x.answer}}catch{}}
function violationSummary(){return "Cảnh báo "+violations.length+"/3 · "+new Set(violations.map(v=>v.index)).size+" câu bị khóa"}
function violationLog(){return violations.map((v,i)=>(i+1)+". "+partName(queue[v.index]?.kind)+" · Câu "+navigationInfo(queue,v.index).partNumber+" · "+v.reason+" · "+new Date(v.at).toLocaleString("vi-VN")).join("\n")}
function updateExamProgress(){if(!examMode)return;let nav=navigationInfo(queue,pos),n=queue.filter(q=>C.complete(q,answers[key(q)])).length;$("slideCounter").textContent=(nav.rank+1)+"/"+queue.length+" · Đã làm "+n+"/"+queue.length+(nav.mixed?" · Số gốc "+(pos+1):"")+(student?" · "+violationSummary():"");lhmRenderExamPanel();}
function lhmRenderExamPanel(){
 if(!student||!examMode||!startedAt||!queue.length||submitted||examLock){document.body.classList.remove("lhmExamPanelActive");return}
 let panel=$("lhmExamPanel");if(!panel){panel=el("aside",undefined,$("presentView"));panel.id="lhmExamPanel";panel.setAttribute("aria-label","Bảng số câu hỏi")}
 document.body.classList.add("lhmExamPanelActive");
 const oldScroll=panel.scrollTop;panel.replaceChildren();
 el("h3","Phiếu làm bài",panel);
 const done=queue.filter(q=>C.complete(q,answers[key(q)])).length;
 el("p","Đã làm "+done+"/"+queue.length+" · Còn "+(queue.length-done),panel).className="lhmProgressText";
 const progress=el("progress",undefined,panel);progress.max=queue.length;progress.value=done;progress.setAttribute("aria-label","Tiến độ làm bài");
 for(const group of tocGroups(queue)){
  el("div",group.title,panel).className="lhmExamGroup";
  const grid=el("div",undefined,panel);grid.className="lhmExamGrid";
  for(const [n,{q,i}] of group.items.entries()){
   const answered=C.complete(q,answers[key(q)]),locked=isQuestionLocked(i),btn=el("button",String(n+1),grid);
   btn.type="button";btn.classList.toggle("answered",answered);btn.classList.toggle("current",i===pos);btn.classList.toggle("locked",locked);
   if(i===pos)btn.setAttribute("aria-current","true");
   btn.setAttribute("aria-label",partName(q.kind)+" · Câu "+(n+1)+" · "+(locked?"Bị khóa":answered?"Đã làm":"Chưa làm"));
   btn.disabled=!!pendingViolation;
   btn.onclick=()=>{if(submitted||pendingViolation||examLock)return;pos=i;saveExam();show()};
  }
 }
 el("p","Viền đậm: đang làm · Xanh nhạt: đã trả lời · Trắng: chưa trả lời · Viền đỏ: bị khóa",panel).className="lhmLegend";
 panel.scrollTop=oldScroll;
}

let pilotPromise;
async function getSharedQuestion(f,id,v){
 let q;if(f){let entry=files.get(f);if(!entry)throw Error("Tệp trong link không còn ở phiên bản ngân hàng này.");q=(await getFile(entry)).rows.find(x=>x.id===id)}
 else{pilotPromise??=fetch("lessons/boyle-khoi12.json").then(r=>{if(!r.ok)throw Error("Không tải được bài cũ.");return r.json()});q=(await pilotPromise).find(x=>x.id===id)}
 if(!q)throw Error("Không tìm thấy câu "+id+".");if(v!==undefined&&v!==null){q=C.variant(q,v);if(!q)throw Error("Mã đổi số không hợp lệ.")}
 return q;
}
function studentMode(){$("randomAgain").hidden=true;randomRun=null;document.body.classList.remove("sharedBoot");student=true;clearEditorAdmin();document.body.classList.add("student");$("catalogView").hidden=true;$("presentView").hidden=false;}

function stopClock(){if(clockTimer!==null){clearInterval(clockTimer);clockTimer=null}$("clockBox").hidden=true}
function tickClock(){if(!startedAt)return;inspectGuardWindow();if(examLock)return;let now=Date.now(),end=finishedAt||now;
 let sec=examMode?C.remaining(deadline,end):Math.max(0,Math.floor((end-startedAt)/1000));
 $("examClock").textContent=C.formatTime(sec);$("clockBox").classList.toggle("urgent",examMode&&!submitted&&sec<=60);
 if(examMode&&!submitted&&sec===0)finishExam(true)
}
function startClock(){stopClock();$("clockBox").hidden=false;$("clockLabel").textContent=examMode?"Còn lại":"Đã làm";tickClock();if(!submitted)clockTimer=setInterval(tickClock,500)}
function resultText(r,info,title,elapsed){
 const points=r.points===null?"Chưa có điểm tự động":r.points.toFixed(2).replace(".",",")+" / 10";
 return ["LỚP HỌC THẦY MINH – KẾT QUẢ","Họ tên: "+(info.name||"Chưa nhập"),"Lớp: "+(info.cls||"—"),"Bài: "+title,"Điểm: "+points,"Hoàn thành: "+r.done+"/"+r.total+" câu","Thời gian: "+elapsed,r.ungraded?"Câu chưa chấm tự động: "+r.ungraded:"","Điểm luyện tập tính trên thiết bị."].filter(Boolean).join("\n")
}

/* Result receipt: generated only from a finished local attempt; no answer key exposed. */
function receiptFingerprint(s){
 let a=2166136261,b=0x9e3779b9;
 for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519)}
 return "LHM-"+(a>>>0).toString(16).padStart(8,"0").toUpperCase()+"-"+(b>>>0).toString(16).padStart(8,"0").toUpperCase();
}
function receiptData(r,locked){
 const end=locked?examLock.at:finishedAt;
 const elapsed=C.formatTime(Math.max(0,Math.floor((end-startedAt)/1000)));
 const points=r.points===null?"Chưa có điểm tự động":r.points.toFixed(2).replace(".",",")+" / 10";
 const completed=r.rows.filter(x=>x.done&&x.score===1).length;
 const partial=r.rows.filter(x=>x.done&&x.score!==null&&x.score>0&&x.score<1).length;
 const wrong=r.rows.filter(x=>x.done&&x.score===0).length;
 const fmt=t=>new Date(t).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",hour12:false});
 const code=receiptFingerprint(JSON.stringify([examToken,studentInfo.name,studentInfo.cls,startedAt,end,locked,locked?examLock.reason:"",queue.map(q=>[key(q),answers[key(q)]??null]),violations,readRetryHistory().count]));
 let details=[["Họ và tên",studentInfo.name||"Chưa nhập"],["Lớp",studentInfo.cls||"—"],["Bài tập",examTitle],["Chế độ",examMode?(reviewMode==="practice"?"Luyện tập":"Kiểm tra"):"Bài một câu"],["Bắt đầu (GMT+7)",fmt(startedAt)],["Kết thúc (GMT+7)",fmt(end)],["Thời gian làm",elapsed],["Hoàn thành",r.done+"/"+r.total+" câu"],["Chưa hoàn thành",String(r.total-r.done)]];
 if(locked)details.push(["Lý do khóa",examLock.reason]);else details.push(["Đúng hoàn toàn",String(completed)],["Đúng một phần",String(partial)],["Sai (đã hoàn thành)",String(wrong)],["Chưa chấm tự động",String(r.ungraded)]);
 const history=readRetryHistory();details.push(["Lượt làm",String(history.count+1)],["Số lượt bị khóa trước đó",String(history.count)],["Cảnh báo màn hình",violationSummary()],["Mã đối chiếu",code]);
 const logs=violations.length?violationLog().split("\n"):[];const last=history.entries.at(-1);if(last?.lock)logs.push("Lượt trước bị khóa: "+fmt(last.lock.at)+" · "+last.lock.reason);
 const message=["LỚP HỌC THẦY MINH – "+(locked?"BÀI BỊ KHÓA":"KẾT QUẢ"),locked?"Trạng thái: Bị khóa":"Điểm: "+points,...details.map(x=>x.join(": ")),...logs,"Gửi kèm ảnh PNG kết quả cùng mã đối chiếu.","Kết quả tính trên thiết bị, mã không phải chữ ký máy chủ."].join("\n");
 return {code,locked,points,details,logs,message};
}
function receiptWrap(ctx,text,max){
 let lines=[];for(const para of String(text).split("\n")){let line="";for(const word of para.split(/\s+/)){if(!word)continue;const next=line?line+" "+word:word;if(ctx.measureText(next).width<=max){line=next;continue}if(line)lines.push(line);line="";for(const ch of word){if(line&&ctx.measureText(line+ch).width>max){lines.push(line);line=""}line+=ch}}lines.push(line)}return lines;
}
function drawReceipt(data){
 const canvas=document.createElement("canvas"),width=1000,margin=54;
 canvas.width=width;let ctx=canvas.getContext("2d");if(!ctx)throw Error("Thiết bị không hỗ trợ tạo ảnh.");
 const font=(n,b=false)=> (b?"700 ":"400 ")+n+"px Arial, sans-serif";
 ctx.font=font(26,true);
 const entries=data.details.map(([k,v])=>({k,lines:receiptWrap(ctx,v,590)}));
 ctx.font=font(22);
 const logs=data.logs.flatMap(t=>receiptWrap(ctx,t,860));
 const total=258+entries.reduce((n,e)=>n+Math.max(60,e.lines.length*34+24),0)+(logs.length?50+logs.length*30:0)+124;
 canvas.height=total;ctx=canvas.getContext("2d");ctx.fillStyle="#f3f6fb";ctx.fillRect(0,0,width,total);ctx.fillStyle="#fff";ctx.fillRect(24,24,width-48,total-48);ctx.fillStyle="#102b50";ctx.fillRect(24,24,width-48,142);
 const txt=(t,x,y,color="#142c49",size=26,bold=false)=>{ctx.font=font(size,bold);ctx.fillStyle=color;ctx.fillText(t,x,y)};
 txt("LỚP HỌC THẦY MINH",margin,80,"#ffffff",38,true);txt("Phiếu kết quả · Zalo 0946111107",margin,125,"#dbeafe",25);
 txt(data.locked?"BÀI KIỂM TRA ĐÃ BỊ KHÓA":"ĐÃ NỘP BÀI",margin,205,data.locked?"#b91c1c":"#126b44",29,true);
 if(!data.locked)txt(data.points,margin,246,"#102b50",36,true);
 let y=270;for(const e of entries){txt(e.k,margin,y+24,"#52657a",23);e.lines.forEach((t,i)=>txt(t,350,y+24+i*34,"#142c49",26,true));y+=Math.max(60,e.lines.length*34+24);ctx.strokeStyle="#e0e7ef";ctx.beginPath();ctx.moveTo(margin,y-12);ctx.lineTo(width-margin,y-12);ctx.stroke()}
 if(logs.length){txt("Nhật ký cảnh báo",margin,y+20,"#a12720",24,true);y+=45;for(const t of logs){txt(t,margin,y,"#a12720",22);y+=30}}
 txt("Ảnh tự tạo từ bài làm đã kết thúc trên thiết bị.",margin,y+35,"#52657a",22);txt("Mã đối chiếu không phải xác thực máy chủ.",margin,y+68,"#52657a",22);
 return canvas;
}


function addResultReceipt(box,r,locked){
 const panel=el("section",undefined,box);panel.className="resultReceipt";
 panel.style.cssText="margin:0 auto;max-width:520px;text-align:center;user-select:none;-webkit-user-select:none";
 const preview=el("img",undefined,panel);preview.alt="Ảnh phiếu kết quả";preview.style.cssText="display:block;width:100%;height:auto;border:1px solid #d8e2ee;border-radius:12px;background:white";
 const button=el("button","📷 Chụp ảnh gửi Thầy",panel);button.type="button";button.className="primary";
 button.style.cssText="width:calc(100% - 10px);min-height:50px;font-size:17px;font-weight:700;border-radius:12px;padding:12px 16px";
 const status=el("p","",panel);status.setAttribute("role","status");status.style.cssText="font-size:13px;margin:8px 0 0;line-height:1.5";status.hidden=true;
 const version=el("small","V49 · Chỉ gửi ảnh PNG",panel);version.style.cssText="display:block;color:#63758b;margin-top:4px;font-size:11px";
 let image=null,busy=false;
 function notify(message){status.textContent=message;status.hidden=!message}
 function prepare(){
  if(image)return image;
  const data=receiptData(r,locked),canvas=drawReceipt(data),url=canvas.toDataURL("image/png");
  if(!url.startsWith("data:image/png;base64,"))throw Error("Không xuất được ảnh PNG.");
  const bytes=Uint8Array.from(atob(url.split(",")[1]),c=>c.charCodeAt(0));
  if(bytes.length<8||![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))throw Error("Tệp không phải PNG.");
  const blob=new Blob([bytes],{type:"image/png"}),filename=data.code+".png";
  let file=null;try{file=new File([blob],filename,{type:"image/png"})}catch{}
  image={url,filename,file,blob};preview.src=url;preview.hidden=false;return image;
 }
 function download(img){
  const link=document.createElement("a");link.href=img.url;link.download=img.filename;link.style.display="none";
  document.body.append(link);try{link.click()}finally{link.remove()}
  notify("Hãy chọn ảnh vừa tải trong Zalo và gửi Thầy. Không dán chữ từ ghi chú. Nếu chưa tải được, nhấn giữ ảnh phía trên để lưu ảnh.");
 }
 try{prepare()}catch{preview.hidden=true;notify("Nhấn nút để tạo lại ảnh.")}
 button.onclick=async()=>{
  if(busy)return;busy=true;button.disabled=true;notify("");
  try{
   const img=prepare();let supports=false;
   try{supports=!!(img.file&&navigator.share&&navigator.canShare&&navigator.canShare({files:[img.file]}))}catch{}
   if(supports){
    try{await navigator.share({files:[img.file]});notify("Chọn Zalo hoặc ứng dụng gửi ảnh. Kiểm tra có ảnh đính kèm.")}
    catch(e){if(e.name==="AbortError")notify("Đã hủy. Nhấn lại để gửi ảnh.");else download(img)}
   }else download(img);
  }catch(e){notify("Chưa tạo hoặc tải được ảnh. Nhấn lại để thử; nếu vẫn lỗi, báo Thầy.")}
  finally{busy=false;button.disabled=false}
 };
}

// Browser-level signals only; OS overlays may be invisible.
let guardBaseline=null,guardResizeTimer=null,guardBlurTimer=null,guardFullscreen=false,guardSuspiciousAt=0,guardRotationAt=0;
function guardMetrics(){
 const angle=screen.orientation?.angle??window.orientation??0,v=window.visualViewport;
 return {w:innerWidth,h:innerHeight,sw:screen.width,sh:screen.height,angle,ow:outerWidth,oh:outerHeight,vw:v?v.width*v.scale:innerWidth,vh:v?v.height*v.scale:innerHeight,aw:screen.availWidth,ah:screen.availHeight};
}
function guardMobile(){return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)||navigator.maxTouchPoints>1&&matchMedia("(pointer:coarse)").matches}
function guardTyping(){return !!document.activeElement?.matches('textarea,input:not([type=radio]):not([type=checkbox]),[contenteditable=true]')}
function guardSmallWindow(m,typing=false){
 const sw=Math.max(m.sw||0,m.aw||0),sh=Math.max(m.sh||0,m.ah||0);
 const w=Math.min(m.w,m.vw||m.w),h=Math.min(m.h,m.vh||m.h);
 return sw>0&&sh>0&&(w/sw<.82||(!typing&&h/sh<.64)||(m.ow>0&&m.ow/sw<.82)||(m.oh>0&&!typing&&m.oh/sh<.64));
}
function guardShrunk(b,m,typing=false){
 if(!b||b.angle!==m.angle)return false;
 return Math.min(m.w,m.vw||m.w)<Math.min(b.w,b.vw||b.w)*.87||
 (m.sw>0&&b.sw>0&&m.sw<b.sw*.87)||
 (!typing&&(Math.min(m.h,m.vh||m.h)<Math.min(b.h,b.vh||b.h)*.80&&b.h-m.h>75||
 (m.sh>0&&b.sh>0&&m.sh<b.sh*.80)));
}
function inspectGuardWindow(){
 if(!strictExamActive())return;
 const now=Date.now(),m=guardMetrics(),typing=guardTyping();
 if(guardBaseline&&m.angle!==guardBaseline.angle){
  guardBaseline={...guardBaseline,angle:m.angle,w:guardBaseline.h,h:guardBaseline.w,vw:guardBaseline.vh,vh:guardBaseline.vw,sw:guardBaseline.sh,sh:guardBaseline.sw};guardRotationAt=now;guardSuspiciousAt=0;return;
 }
 if(now-guardRotationAt<1500)return;
 const bad=(guardMobile()&&guardSmallWindow(m,typing))||guardShrunk(guardBaseline,m,typing)||(!guardMobile()&&guardBaseline&&((m.ow>0&&guardBaseline.ow>0&&m.ow<guardBaseline.ow*.92)||(m.oh>0&&guardBaseline.oh>0&&m.oh<guardBaseline.oh*.92)));
 if(bad){if(!guardSuspiciousAt)guardSuspiciousAt=now;else if(now-guardSuspiciousAt>=250)lockExam("Phát hiện vùng màn hình bị thu nhỏ bất thường (nghi chia đôi màn hình hoặc cửa sổ nổi)");return}
 guardSuspiciousAt=0;
 if(!guardBaseline)guardBaseline=m;
 else if(!typing&&m.w>=guardBaseline.w&&m.h>=guardBaseline.h)guardBaseline=m;
}
function scheduleGuardWindow(){if(!strictExamActive())return;inspectGuardWindow();clearTimeout(guardResizeTimer);guardResizeTimer=setTimeout(inspectGuardWindow,300)}
window.addEventListener("resize",scheduleGuardWindow);
window.visualViewport?.addEventListener("resize",scheduleGuardWindow);
window.addEventListener("orientationchange",scheduleGuardWindow);
window.addEventListener("blur",()=>{if(!strictExamActive())return;clearTimeout(guardBlurTimer);guardBlurTimer=setTimeout(()=>{if(strictExamActive()&&!document.hasFocus())lockExam("Rời hoặc mất tiêu điểm màn hình làm bài (có thể do cửa sổ nổi hoặc ứng dụng phủ)",false)},300)});
document.addEventListener("fullscreenchange",()=>{if(!strictExamActive())return;if(document.fullscreenElement)guardFullscreen=true;else if(guardFullscreen)lockExam("Thoát chế độ toàn màn hình")});
document.addEventListener("contextmenu",e=>{if(strictExamActive())e.preventDefault()});
document.addEventListener("copy",e=>{if(strictExamActive())e.preventDefault()});
document.addEventListener("cut",e=>{if(strictExamActive())e.preventDefault()});
document.addEventListener("paste",e=>{if(strictExamActive())e.preventDefault()});

function strictExamActive(){return student&&!!examToken&&!!startedAt&&!submitted&&!examLock}
function lockExam(reason,render=true){
 if(!strictExamActive()||pendingViolation)return;
 const k=key(queue[pos]);const old=violations.find(v=>v.index===pos);
 const answer=old?old.answer:answers[k]===undefined?undefined:JSON.parse(JSON.stringify(answers[k]));
 violations.push({index:pos,reason,at:Date.now(),answer});
 pendingViolation=true;saveViolations();
 if(queue.length===1||violations.length>=3){examLock={reason,at:Date.now()};finishedAt=examLock.at;submitted=true;pendingViolation=false;saveViolations();saveDeviceLock();saveExam();if(render)showLockedExam();return}
 saveExam();if(render)showViolationWarning();
}
function showViolationWarning(){
 if(examLock){showLockedExam();return}if(!pendingViolation||submitted||document.hidden)return;
 if($("violationDialog")?.open)return;
 for(const d of document.querySelectorAll("dialog[open]"))d.close();
 closeInk();resetInk();show();
 const v=violations[violations.length-1],d=document.createElement("dialog");d.id="violationDialog";
 el("h2","⚠ CẢNH BÁO "+violations.length+"/3",d);
 el("p",partName(queue[v.index]?.kind)+" · Câu "+navigationInfo(queue,v.index).partNumber+" đã bị khóa.",d);
 el("p","Lý do: "+v.reason,d);el("p","Còn "+(3-violations.length)+" lần trước khi khóa toàn bộ đề. Thời gian vẫn tiếp tục chạy.",d);
 const status=el("p","Hãy trở lại cửa sổ làm bài bình thường.",d);
 const b=el("button","Đã hiểu · Tiếp tục làm bài",d);b.className="primary";
 b.onclick=async()=>{if(!pendingViolation||submitted)return;b.disabled=true;
  if(guardFullscreen&&!document.fullscreenElement&&document.documentElement.requestFullscreen){try{await document.documentElement.requestFullscreen()}catch{status.textContent="Hãy bật lại toàn màn hình để tiếp tục.";b.disabled=false;return}}
  const m=guardMetrics(),typing=guardTyping();if(document.hidden||!document.hasFocus()||(guardMobile()&&guardSmallWindow(m,typing))||guardShrunk(guardBaseline,m,typing)){status.textContent="Hãy khôi phục kích thước màn hình ban đầu, tắt chia đôi/cửa sổ nổi rồi thử lại.";b.disabled=false;return}
  if(submitted||examLock)return;
  pendingViolation=false;guardBaseline=m;guardSuspiciousAt=0;guardRotationAt=0;
  const order=navigationOrder(queue),rank=order.indexOf(pos),next=order.slice(rank+1).find(i=>!isQuestionLocked(i))??order.find(i=>!isQuestionLocked(i));if(next!==undefined)pos=next;
  saveViolations();saveExam();d.close();show();
 };
 d.addEventListener("cancel",e=>e.preventDefault());d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();
}
function showLockedExam(){
 stopClock();leaveProjection();closeInk();resetInk();vipReview=false;
 for(const d of document.querySelectorAll("dialog[open]"))d.close();
 document.body.classList.add("publicFinished","examLocked","submitted");
 $("presentView").hidden=false;$("progress").textContent="Bài kiểm tra đã bị khóa";$("slideCounter").textContent="";
 for(const id of ["question","feedback","rawView","tocGrid","reportContent","mediaContent"])$(id).replaceChildren();
 $("shareBox").hidden=true;
 const box=$("guestScore");box.hidden=false;box.replaceChildren();
 const r=C.examReport(queue,answers,key);
 if(student){addResultReceipt(box,r,true);addRetryLocked(box)}else el("h2","BÀI KIỂM TRA ĐÃ BỊ KHÓA",box);
 addFinishedReview(box);
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)lockExam("Rời tab hoặc chuyển ứng dụng",false);else if(examLock&&!canViewFinished())showLockedExam();else if(pendingViolation)showViolationWarning()});
window.addEventListener("pagehide",()=>lockExam("Thoát hoặc tải lại trang",false));
document.addEventListener("freeze",()=>lockExam("Trang làm bài bị chuyển sang nền",false));
window.addEventListener("hashchange",()=>lockExam("Thay đổi đường link trong khi làm bài"));
window.addEventListener("pageshow",()=>{if(examLock&&!canViewFinished())showLockedExam();else if(pendingViolation)showViolationWarning()});
window.addEventListener("focus",()=>{clearTimeout(guardBlurTimer);if(examLock&&!canViewFinished())showLockedExam();else if(pendingViolation&&!submitted)showViolationWarning()});
window.addEventListener("storage",e=>{if(!strictExamActive())return;if(e.key===violationKey()){restoreViolations();if(pendingViolation&&!examLock)showViolationWarning();else if(!examLock)show()}else if(e.key===examDeviceLockKey()){const v=readDeviceLock();if(v){examLock=v.lock;submitted=true;finishedAt=examLock.at;saveExam();showLockedExam()}}else if(e.key===examStorageKey()&&e.newValue){try{const v=JSON.parse(e.newValue);if(v.examLock){examLock=v.examLock;submitted=true;finishedAt=v.finishedAt;saveDeviceLock();showLockedExam()}}catch{}}});
function summary(){
 if(examLock){showLockedExam();return}if(!submitted)return;leaveProjection();vipReview=false;stopClock();closeInk();resetInk();
 for(const id of ["tocDialog","mediaDialog","reportDialog","violationDialog"])if($(id)?.open)$(id).close();
 for(const id of ["question","feedback","rawView","tocGrid","reportContent","mediaContent"])$(id).replaceChildren();
 reportData=null;checkedState={};$("shareBox").hidden=true;
 document.body.classList.add("publicFinished");$("presentView").hidden=false;$("progress").textContent="Đã nộp bài";$("slideCounter").textContent="";
 let r=C.examReport(queue,answers,key),box=$("guestScore");box.hidden=false;box.replaceChildren();
 if(student){addResultReceipt(box,r,false)}else{el("h2","BÀI LÀM ĐÃ KẾT THÚC",box);el("p","Tổng điểm luyện tập",box);el("strong",r.points===null?"Chưa có điểm tự động":r.points.toFixed(2).replace(".",",")+" / 10",box)}
 addFinishedReview(box);
 if(!student)el("button","Về ngân hàng đề",box).onclick=bankMode;
}
function finishExam(auto=false){if(examLock||submitted||!startedAt||!queue.length)return;pendingViolation=false;saveViolations();submitted=true;finishedAt=auto?Math.min(Date.now(),deadline):Date.now();document.body.classList.add("submitted");saveExam();summary()}
$("returnScore").onclick=summary;
$("submitExam").onclick=()=>{if(submitted)return;let n=queue.filter(q=>C.complete(q,answers[key(q)])).length;const d=document.createElement("dialog");el("h2","Xác nhận nộp bài",d);el("p","Đã trả lời "+n+"/"+queue.length+" câu. Sau khi nộp sẽ hiện phiếu kết quả.",d);const back=el("button","Tiếp tục làm",d),ok=el("button","Nộp bài",d);back.onclick=()=>d.close();ok.onclick=()=>{d.close();finishExam(false)};d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal()};
$("reportBtn").onclick=()=>{};$("closeReport").onclick=()=>$("reportDialog").close();
$("copyReport").onclick=()=>{};$("downloadReport").onclick=()=>{};
$("studentToc").onclick=()=>$("toc").click();
async function shared(p){
 let hp=new URLSearchParams(location.hash.slice(1)),token=hp.get("de"),file=p.get("file"),id=p.get("q"),lesson=p.get("lesson");
 const singlePage=/\/cau(?:-v(?:47|49|51|53|55|56|57|58|59))?\.html$/.test(location.pathname),singleCode=p.get("c")||hp.get("c");
 if(singlePage||singleCode){if(!singleCode)throw Error("Thiếu mã câu hỏi. Hãy mở lại link đầy đủ.");hp=new URLSearchParams({c:singleCode});token=null;file=null;id=null;lesson=null;}
 if(hp.has("c")&&(hp.has("d")||hp.has("de")))throw Error("Link có mã câu và mã đề xung đột.");
 if(hp.has("c")){const q=decodeShortQuestion(hp.get("c"));file=q.file;id=q.id;lesson=q.lesson;p=new URLSearchParams();if(q.v!==null)p.set("v",q.v)}
 if(hp.has("d")){token=expandExam(hp.get("d"));hp.set("title",hp.get("t")||"Bài luyện tập");hp.set("mode",hp.get("r")==="p"?"practice":"exam")}
 if(!token&&!file&&!lesson&&!id)return false;await acInit(hp);studentMode();document.body.classList.add("loadingShared");$("progress").textContent="Đang tải đề…";$("question").textContent="Đang đọc câu hỏi từ ngân hàng. Vui lòng chờ.";
 if(token){let entries=C.decodeExam(token),loaded=[];$("progress").textContent="Đang tải đề "+entries.length+" câu…";
   const groups=new Map();for(const entry of entries){let f=entry.fileId||"pilot";if(!groups.has(f))groups.set(f,[]);groups.get(f).push(entry)}
   // Load each source once, then reconstruct the exact original order.
   for(let i=0;i<entries.length;i+=12){loaded.push(...await Promise.all(entries.slice(i,i+12).map(e=>getSharedQuestion(e.fileId,e.id,e.variant))));$("question").textContent="Đã tải "+loaded.length+"/"+entries.length+" câu."}document.body.classList.remove("loadingShared");
   examMode=true;reviewMode=hp.get("mode")==="practice"?"practice":"exam";const sq=hp.get("sq")==="1",sa=hp.get("sa")==="1";examToken=token+(sq||sa?"|shuffle:"+(sq?1:0)+(sa?1:0):"")+(acId?"|ac:"+acId:"");if(sq||sa){let state=2166136261;for(const ch of token){state=Math.imul(state^ch.charCodeAt(0),16777619)>>>0}try{const sk="lhm-studio-shuffle-v1:"+examToken;let saved=localStorage.getItem(sk);if(saved===null){state=crypto.getRandomValues(new Uint32Array(1))[0];localStorage.setItem(sk,String(state))}else if(/^\d{1,10}$/.test(saved))state=Number(saved)>>>0}catch{}const rand=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296},mix=arr=>{const b=arr.slice();for(let i=b.length-1;i>0;i--){let j=Math.floor(rand()*(i+1));[b[i],b[j]]=[b[j],b[i]]}return b};if(sq)loaded=tocGroups(loaded).flatMap(g=>mix(g.items.map(x=>x.q)));if(sa)loaded=loaded.map(q=>q.kind==="TN"?{...q,options:mix(q.options)}:q)}queue=loaded;pos=navigationOrder(queue)[0]??0;answers={};checkedState={};submitted=false;duration=Number(hp.get("m")||45);if(!Number.isInteger(duration)||duration<1||duration>180)throw Error("Thời gian đề không hợp lệ.");examTitle=(hp.get("title")||"Bài luyện tập").slice(0,100);startedAt=0;deadline=0;finishedAt=0;studentInfo={name:"",cls:""};
   try{let old=JSON.parse(localStorage.getItem(examStorageKey())||"null");if(old&&typeof old.answers==="object"&&old.answers){answers=old.answers;submitted=old.submitted===true;pos=Math.max(0,Math.min(queue.length-1,Number.isInteger(old.pos)?old.pos:0));startedAt=Number(old.startedAt)||0;deadline=startedAt?startedAt+duration*60000:0;finishedAt=Number(old.finishedAt)||0;studentInfo=old.studentInfo||studentInfo;examLock=old.examLock&&typeof old.examLock.reason==="string"&&Number.isFinite(old.examLock.at)?old.examLock:null;violations=validViolations(old.violations);pendingViolation=!!old.pendingViolation}}catch{}
   restoreViolations();const priorLock=readDeviceLock();if(priorLock){violations=validViolations(priorLock.violations||violations);examLock=priorLock.lock;startedAt=startedAt||priorLock.startedAt||examLock.at;finishedAt=examLock.at;submitted=true;studentInfo=priorLock.studentInfo||studentInfo;answers=priorLock.answers||answers}else if(examLock){saveDeviceLock()}
   document.body.classList.add("examStudent");document.body.classList.toggle("submitted",submitted);if(submitted)for(const q of queue)checkedState[key(q)]=C.score(q,answers[key(q)]);
   if(startedAt){if(examLock){submitted=true;showLockedExam()}else if(submitted)summary();else{guardBaseline=guardMetrics();guardFullscreen=!!document.fullscreenElement;show();startClock();if(!submitted){if(violations.length>=3){pendingViolation=false;violations=violations.slice(0,2);lockExam("Mở lại trang sau 3 cảnh báo")}else if(pendingViolation)showViolationWarning();else lockExam("Mở lại trang khi bài kiểm tra chưa nộp")}}}else{$("startTitle").textContent=examTitle;$("startInfo").textContent=queue.length+" câu · "+duration+" phút · "+"Không rời tab, chia đôi màn hình, dùng cửa sổ nổi hoặc AI phủ, tải lại trang. Đề nhiều câu: khóa câu đang làm ở 2 lần đầu; lần thứ 3 khóa cả đề. Đề 1 câu: khóa ngay.";prefillRetryStudent();$("presentView").hidden=true;$("startDialog").showModal()}return true;
 }
 if(!id||(!file&&lesson!=="boyle-khoi12"))throw Error("Link bài tập không hợp lệ.");
 queue=[await getSharedQuestion(file,id,p.get("v"))];if(queue.length!==1)throw Error("Link một câu không hợp lệ.");examToken="single:"+JSON.stringify([file||lesson,id,p.get("v")??""]);deadline=0;document.body.classList.remove("examStudent","submitted");document.body.classList.remove("loadingShared");pos=0;answers={};checkedState={};examMode=false;submitted=false;startedAt=0;finishedAt=0;reviewMode="practice";examTitle=questionShareTitle(queue[0]);studentInfo={name:"",cls:""};examLock=null;try{const old=JSON.parse(localStorage.getItem(examStorageKey())||"null");if(old&&old.startedAt){answers=old.answers||{};studentInfo=old.studentInfo||studentInfo;startedAt=Number(old.startedAt)||0;finishedAt=Number(old.finishedAt)||0;submitted=old.submitted===true;examLock=old.examLock||null}}catch{}const prior=readDeviceLock();if(prior){examLock=prior.lock;studentInfo=prior.studentInfo||studentInfo;answers=prior.answers||answers;startedAt=startedAt||prior.startedAt||examLock.at;finishedAt=examLock.at;submitted=true}if(examLock){submitted=true;showLockedExam()}else if(startedAt){if(submitted)summary();else lockExam("Mở lại trang khi bài tập chưa nộp")}else{$("startTitle").textContent=examTitle;$("startInfo").textContent="1 câu · Không giới hạn thời gian · Rời hoặc thu nhỏ màn hình sẽ khóa bài.";prefillRetryStudent();$("presentView").hidden=true;$("startDialog").showModal()}return true;
}
$("startDialog").addEventListener("cancel",e=>e.preventDefault());$("startForm").onsubmit=e=>{e.preventDefault();let name=$("studentName").value.trim(),cls=$("studentClass").value.trim();if(!name||!cls)return;studentInfo={name,cls};if(student&&examToken){if(guardMobile()&&guardSmallWindow(guardMetrics(),guardTyping())){alert("Hãy tắt chia đôi màn hình hoặc cửa sổ nổi, mở trình duyệt toàn màn hình rồi bắt đầu.");return}try{localStorage.setItem("lhm-lock-test","1");localStorage.removeItem("lhm-lock-test")}catch{alert("Trình duyệt không hỗ trợ lưu trạng thái khóa. Hãy mở bằng trình duyệt thường.");return}}startedAt=Date.now();deadline=examMode?startedAt+duration*60000:0;saveExam();$("startDialog").close();$("presentView").hidden=false;show();startClock();if(strictExamActive()){guardBaseline=guardMetrics();guardSuspiciousAt=0;guardRotationAt=0;guardFullscreen=!!document.fullscreenElement;if(document.documentElement.requestFullscreen&&!document.fullscreenElement){document.documentElement.requestFullscreen().then(()=>{if(strictExamActive()){guardFullscreen=true;guardBaseline=guardMetrics();guardSuspiciousAt=0;inspectGuardWindow()}}).catch(()=>{})}}};
const mobileToolsToggle=$("mobileToolsToggle");
function closeMobileTools(){ $("presentView").classList.remove("mobileToolsOpen");mobileToolsToggle.setAttribute("aria-expanded","false");}
mobileToolsToggle.onclick=()=>{let on=$("presentView").classList.toggle("mobileToolsOpen");mobileToolsToggle.setAttribute("aria-expanded",String(on))};
$("slideTools").addEventListener("click",e=>{if(e.target.closest("button")&&!["fontDown","fontUp"].includes(e.target.id))closeMobileTools()});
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
function moveQuestion(delta){if(!submitted&&pendingViolation)return;if(submitted&&!canViewFinished())return;const info=navigationInfo(queue,pos),next=info.order[info.rank+delta];if(info.rank<0||next===undefined)return;pos=next;saveExam();show()}
function partName(kind){return {TN:"Phần I",DS:"Phần II",TLN:"Phần III",TL:"Phần IV"}[kind]||"Phần khác"}
$("toc").onclick=()=>{
 if((submitted&&!canViewFinished())||(!submitted&&pendingViolation)||!queue.length)return;
 let g=$("tocGrid");g.replaceChildren();let canReview=allowReview();
 let count=queue.filter(q=>C.complete(q,answers[key(q)])).length;
 $("tocSummary").textContent=queue.length+" câu · Đã làm "+count+"/"+queue.length+" · Số câu tính riêng từng phần"+(student?" · "+violationSummary():"");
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
   if(isQuestionLocked(i)){b.textContent="🔒 "+(sectionIndex+1);b.style.borderColor="#b91c1c";b.style.color="#b91c1c";b.setAttribute("aria-label",b.getAttribute("aria-label")+" · Bị khóa")}
    b.title=b.getAttribute("aria-label");
   b.onclick=()=>{pos=i;saveExam();$("tocDialog").close();show()};
  }
 }
 $("tocDialog").showModal();g.querySelector(".current")?.scrollIntoView({block:"nearest"});
};
$("closeToc").onclick=()=>$("tocDialog").close();
function openMedia(im){let b=$("mediaContent");b.replaceChildren();if(im.classList.contains("tikzLiveFigure")){let svg=im.querySelector(".tikzCompiledHost svg");if(im.dataset.tikzState==="ready"&&svg){const copy=svg.cloneNode(true);copy.style.width="100%";copy.style.height="auto";b.append(copy)}else{const fallback=im.querySelector("img.diagram:not([hidden])");if(fallback){let img=el("img",undefined,b);img.src=fallback.src;img.alt=fallback.alt}else el("p","Hình đang chờ biên dịch hoặc chưa biên dịch được.",b)}}else{let img=el("img",undefined,b);img.src=im.src;img.alt=im.alt||"Hình minh họa"}$("mediaDialog").showModal()}
$("mediaClose").onclick=()=>$("mediaDialog").close();
let inkColor="#194fb0",eraser=false,strokes=[],stroke=null,inkW=0,inkH=0;
const canvas=$("inkCanvas");

const inkPaperModes=["overlay","blank","ruled","grid","notebook"];
let inkPaper="overlay",inkSpacing=1;
function updateInkPaper(){
 const layer=$("inkLayer");
 layer.dataset.paper=inkPaper;
 layer.style.setProperty("--ink-line-step",(28*inkSpacing)+"px");
 layer.style.setProperty("--ink-grid-step",(24*inkSpacing)+"px");
 layer.style.setProperty("--ink-cell-step",(9*inkSpacing)+"px");
 layer.style.setProperty("--ink-major-step",(45*inkSpacing)+"px");
 for(const b of document.querySelectorAll("[data-ink-paper]")){const active=b.dataset.inkPaper===inkPaper;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active))}
 for(const b of document.querySelectorAll("[data-ink-spacing]")){const active=Number(b.dataset.inkSpacing)===inkSpacing;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));b.disabled=inkPaper==="overlay"||inkPaper==="blank"}
}
function setInkPaper(mode){if(!inkPaperModes.includes(mode))return;inkPaper=mode;updateInkPaper()}
function setInkSpacing(value){if(![0.75,1,1.5].includes(value))return;inkSpacing=value;updateInkPaper()}
for(const b of document.querySelectorAll("[data-ink-paper]"))b.onclick=()=>setInkPaper(b.dataset.inkPaper);
for(const b of document.querySelectorAll("[data-ink-spacing]"))b.onclick=()=>setInkSpacing(Number(b.dataset.inkSpacing));
updateInkPaper();

function redrawInk(){let ctx=canvas.getContext("2d");if(!ctx)return;ctx.setTransform(canvas.width/Math.max(1,inkW),0,0,canvas.height/Math.max(1,inkH),0,0);ctx.clearRect(0,0,inkW,inkH);for(const s of [...strokes,...(stroke?[stroke]:[])]){ctx.globalCompositeOperation=s.erase?"destination-out":"source-over";ctx.strokeStyle=s.color;ctx.fillStyle=s.color;ctx.lineWidth=s.erase?22:3.2;ctx.lineCap="round";ctx.lineJoin="round";ctx.beginPath();let p=s.points[0];ctx.moveTo(p.x*inkW,p.y*inkH);for(let v of s.points)ctx.lineTo(v.x*inkW,v.y*inkH);if(s.points.length===1)ctx.lineTo(p.x*inkW+.1,p.y*inkH+.1);ctx.stroke()}ctx.globalCompositeOperation="source-over"}
function sizeInk(){if($("inkLayer").hidden)return;let r=canvas.getBoundingClientRect();inkW=Math.max(1,r.width);inkH=Math.max(1,r.height);canvas.width=Math.round(inkW*devicePixelRatio);canvas.height=Math.round(inkH*devicePixelRatio);redrawInk()}
function resetInk(){strokes=[];stroke=null;redrawInk()}
function closeInk(){if(!$("inkLayer").hidden){$("inkLayer").hidden=true;stroke=null}}
$("pen").onclick=()=>{if(student&&((examLock&&!canViewFinished())||pendingViolation||isQuestionLocked()&&!canViewFinished()))return;$("inkLayer").hidden=false;updateInkPaper();sizeInk()};$("studentPen").onclick=()=>$("pen").click();
$("inkClose").onclick=closeInk;$("inkClear").onclick=resetInk;$("inkUndo").onclick=()=>{strokes.pop();redrawInk()};
$("inkErase").onclick=()=>{eraser=!eraser;$("inkErase").classList.toggle("active",eraser)};
for(let b of document.querySelectorAll(".inkColor"))b.onclick=()=>{inkColor=b.dataset.color;eraser=false;$("inkErase").classList.remove("active");for(let x of document.querySelectorAll(".inkColor"))x.classList.toggle("active",x===b)};
function inkPoint(e){let r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)/Math.max(1,r.width),y:(e.clientY-r.top)/Math.max(1,r.height)}}
canvas.onpointerdown=e=>{if(stroke)return;canvas.setPointerCapture(e.pointerId);stroke={pointer:e.pointerId,color:inkColor,erase:eraser,points:[inkPoint(e)]};redrawInk()};
canvas.onpointermove=e=>{if(stroke?.pointer===e.pointerId){stroke.points.push(inkPoint(e));redrawInk()}};
function endInk(e){if(stroke?.pointer===e.pointerId){strokes.push(stroke);stroke=null;redrawInk()}}
canvas.onpointerup=endInk;canvas.onpointercancel=endInk;window.addEventListener("resize",sizeInk);


$("treeSearch").oninput=treeRender;
function isSharedRoute(){const p=new URLSearchParams(location.search),hp=new URLSearchParams(location.hash.slice(1));return /\/cau(?:-v(?:47|49|51|53|55|56|57|58|59))?\.html$/.test(location.pathname)||p.has("c")||p.has("q")||p.has("file")||p.has("lesson")||hp.has("c")||hp.has("d")||hp.has("de")}
window.addEventListener("hashchange",()=>location.reload());
/* V59 exam-code preview: independent Worker. Old links/VIP remain unchanged. */
const AC_API="https://lhm-exam-codes.lienminh102.workers.dev";
let acId="",acCode="",acGranted=false,acScope="",acRows=[];
const acDevice=()=>{try{let s=localStorage.getItem("lhm-exam-review-device-v1");if(!/^[a-f0-9-]{36}$/.test(s||"")){s=crypto.randomUUID();localStorage.setItem("lhm-exam-review-device-v1",s)}return s}catch{return crypto.randomUUID()}};
async function acDigest(s){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(n=>n.toString(16).padStart(2,"0")).join("")}
async function acApi(route,data,admin=false){if(admin&&!canEdit())throw Error("Đăng nhập ADMIN trước.");let r=await fetch(AC_API+route,{method:"POST",headers:{"Content-Type":"application/json",...(admin?{Authorization:"Bearer "+editorAdminSecret}:{})},body:JSON.stringify(data),cache:"no-store"});let j;try{j=await r.json()}catch{throw Error("Worker mã đề chưa sẵn sàng.")}if(!r.ok)throw Error(j.error||"Không kết nối được Worker mã đề.");return j}
function acReset(){acId="";acCode="";acGranted=false;acScope=""}
async function acInit(hp){acReset();if(!hp.has("ac"))return;acId=hp.get("ac");if(!/^[0-9a-f-]{36}$/.test(acId))throw Error("Mã định danh đề không hợp lệ.");let p=new URLSearchParams(location.hash.slice(1));p.delete("ac");acScope=await acDigest(p.toString())}
async function acVerify(code){if(!student||!submitted||!acId||examLock)throw Error("Chỉ xem đáp án sau khi nộp bài.");const r=await acApi("/api/review/verify",{id:acId,code,scope:acScope,device:acDevice()});if(r.ok!==true)throw Error("Chưa xác thực được mã.");acCode=code;acGranted=true;return true}
function acOpenReview(){if(!submitted||!acId||examLock)return;const d=document.createElement("dialog");d.className="acDialog";const h=el("h2","Nhập mã xem đáp án",d);el("p","Nhập 6 chữ số do thầy Minh cung cấp. Không cần đăng nhập VIP.",d);let inp=el("input",undefined,d);inp.type="password";inp.inputMode="numeric";inp.maxLength=6;inp.autocomplete="off";inp.placeholder="Mã 6 chữ số";inp.setAttribute("aria-label","Mã xem đáp án");const status=el("p","",d);status.setAttribute("role","status");const row=el("div",undefined,d);row.className="actions";const ok=el("button","Mở đáp án",row),cancel=el("button","Đóng",row);ok.className="primary";cancel.onclick=()=>d.close();const verify=async()=>{if(ok.disabled)return;let code=inp.value.trim();if(!/^\d{6}$/.test(code)){status.textContent="Nhập đúng 6 chữ số.";return}ok.disabled=true;status.textContent="Đang xác thực…";try{await acVerify(code);inp.value="";d.close();document.body.classList.remove("publicFinished","examLocked");document.body.classList.add("submitted");$("guestScore").hidden=true;pos=navigationOrder(queue)[0]??0;show()}catch(e){status.textContent=e.message}finally{ok.disabled=false}};ok.onclick=verify;inp.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();verify()}};d.addEventListener("close",()=>d.remove(),{once:true});document.body.append(d);d.showModal();inp.focus()}
function acReviewLocked(){const f=$("feedback");f.replaceChildren();f.className="noticePanel";el("strong","Đáp án theo mã đề",f);el("p",submitted?"Nhập mã 6 số do giáo viên cấp để xem đáp án và lời giải.":"Chỉ mở đáp án sau khi nộp bài.",f);if(submitted&&!examLock)el("button","Nhập mã xem đáp án",f).onclick=acOpenReview}
function acFinished(box){el("button","Nhập mã xem đáp án",box).onclick=acOpenReview}
function acSettings(){const box=$("acEnable");if(!box)return;box.disabled=!canEdit();box.checked=canEdit();$("acSettingHelp").textContent=canEdit()?"Mã 6 số được lưu trong Admin → Mã đáp án theo đề.":"Đăng nhập ADMIN trước khi giao đề để tạo mã riêng."}
function acCopy(value,b){navigator.clipboard.writeText(value).then(()=>{let old=b.textContent;b.textContent="Đã sao chép";setTimeout(()=>{b.textContent=old},1400)}).catch(()=>window.prompt("Sao chép:",value))}
function acShowCreated(exam){let p=$("acCreated");p.hidden=false;p.replaceChildren();el("strong","Mã xem đáp án: "+exam.code,p);el("p","Mã này không nằm trong link gửi học sinh. Chỉ gửi mã khi muốn cho xem đáp án.",p);const b=el("button","Sao chép mã",p);b.onclick=()=>acCopy(exam.code,b)}
function acRenderRows(){const root=$("acList");root.replaceChildren();const needle=$("acSearch").value.trim().toLocaleLowerCase("vi");const rows=acRows.filter(r=>!needle||r.title.toLocaleLowerCase("vi").includes(needle)||r.code.includes(needle));if(!rows.length){el("p","Không có đề phù hợp.",root);return}for(const r of rows){let card=el("section",undefined,root);card.className="acRow";el("h3",r.title,card);el("p",new Date(r.created_at).toLocaleString("vi-VN")+" · "+(r.enabled?"Đang mở":"Đang khóa"),card);const row=el("div",undefined,card);row.className="actions";const code=el("input",undefined,row);code.type="text";code.inputMode="numeric";code.maxLength=6;code.value=r.code;code.setAttribute("aria-label","Mã xem đáp án của "+r.title);const btn=(label,fn)=>{let b=el("button",label,row);b.onclick=()=>fn(b);return b};btn("Sao chép mã",b=>acCopy(r.code,b));btn("Sao chép link",b=>acCopy(r.link,b));const update=async(b,data)=>{b.disabled=true;try{const j=await acApi("/api/admin/update",{id:r.id,...data},true);acRows=acRows.map(x=>x.id===r.id?j.exam:x);acRenderRows();$("acAdminStatus").textContent="Đã lưu."}catch(e){$("acAdminStatus").textContent=e.message}finally{b.disabled=false}};btn("Lưu mã",b=>{if(!/^\d{6}$/.test(code.value)){ $("acAdminStatus").textContent="Mã cần đúng 6 số.";return}update(b,{code:code.value})});btn("Tạo mã mới",b=>{if(confirm("Đổi mã cho đề này? Mã cũ sẽ không còn dùng được."))update(b,{rotate:true})});btn(r.enabled?"Khóa":"Mở",b=>update(b,{enabled:!r.enabled}))}}
async function acLoadAdmin(){if(!canEdit()||!await verifyEditorAdmin())return;const d=$("acAdminDialog");if(!d.open)d.showModal();$("acAdminStatus").textContent="Đang tải…";acRows=[];try{let offset=0;do{const r=await acApi("/api/admin/list",{offset},true);acRows.push(...r.exams);offset+=r.exams.length;if(!r.more)break}while(offset<10000);if(!canEdit()||!d.open)return;acRenderRows();$("acAdminStatus").textContent=acRows.length+" đề đã giao."}catch(e){$("acAdminStatus").textContent=e.message}}
function acInitUI(){
 const nav=document.querySelector(".lhmAdminMenu div");if(nav){const b=el("button","Mã đáp án theo đề",nav);b.id="acAdminOpen";b.onclick=acLoadAdmin}
 const form=$("examForm");const label=el("label",undefined,form);let c=el("input",undefined,label);c.type="checkbox";c.id="acEnable";label.append(" Cấp mã xem đáp án riêng sau khi nộp");const help=el("p","",form);help.id="acSettingHelp";help.className="muted";const submit=form.querySelector('button[type="submit"]');form.insertBefore(label,submit);form.insertBefore(help,submit);
 const created=el("div",undefined,$("shareBox"));created.id="acCreated";created.hidden=true;created.className="noticePanel";
 const d=el("dialog",undefined,document.body);d.id="acAdminDialog";d.className="acDialog";const head=el("div",undefined,d);head.className="dialogHead";el("h2","Mã đáp án theo đề",head);el("button","✕",head).onclick=()=>d.close();const search=el("input",undefined,d);search.id="acSearch";search.type="search";search.placeholder="Tìm tên đề, mã…";search.setAttribute("aria-label","Tìm đề");search.oninput=acRenderRows;el("button","Làm mới",d).onclick=acLoadAdmin;const status=el("p","",d);status.id="acAdminStatus";status.setAttribute("role","status");const list=el("div",undefined,d);list.id="acList";d.addEventListener("close",()=>{list.replaceChildren();acRows=[]});const st=el("style",undefined,document.head);st.textContent=".acDialog{width:min(780px,95vw);max-height:85vh;overflow:auto}.acDialog input{max-width:100%;box-sizing:border-box}.acRow{border:1px solid #cbd5e1;border-radius:9px;padding:12px;margin:10px 0}.acRow h3{margin:.2em 0}.acRow input{max-width:100px}.acRow .actions{display:flex;gap:6px;flex-wrap:wrap}.acDialog .actions{margin-top:12px}#acCreated{margin:12px 0}body.student #acAdminOpen{display:none!important}";
}
acInitUI();
setInterval(()=>{if(!canEdit()){const d=$("acAdminDialog");if(d?.open)d.close();const p=$("acCreated");if(p&&!p.hidden){p.replaceChildren();p.hidden=true}}},10000);

(async()=>{const sharing=isSharedRoute();try{
 if(sharing){studentMode();document.body.classList.add("loadingShared");$("progress").textContent="Đang tải câu hỏi…";$("question").textContent="Đang mở bài được giao…"}
 let r=await fetch("bank-manifest.json?build=73-editor-preserve",{cache:"no-store"});if(!r.ok)throw Error("Không tải được danh mục ngân hàng.");manifest=await r.json();for(const f of [...(manifest.archive||[]),...manifest.files])files.set(f.id,f);
 $("bankCount").textContent=manifest.files.length+" tệp LaTeX · "+Object.keys(manifest.images).length+" ảnh nguồn";
 if(sharing){if(!await shared(new URLSearchParams(location.search)))throw Error("Link không chứa mã bài hợp lệ.");verifyVip().catch(()=>{});return}
 treeRender();$("loadStatus").textContent="Chọn tệp đề để xem các câu. Có thể tìm tên bài ở ô bên trái.";syncVipUI();refreshAdminUI();verifyVip().catch(()=>{});const params=new URLSearchParams(location.search),savedReturn=readBankReturn();if(params.has("bankFile")){const f=manifest.files.find(x=>x.id===params.get("bankFile"));if(f)await openFile(f);else $("loadStatus").textContent="Đề mới chưa có trong danh mục đang tải. Kiểm tra triển khai Pages rồi làm mới."}else if(params.get("wordStudio")==="1")$("studioOpen")?.click();else if(savedReturn&&params.get("resume")==="1")await restoreBankReturn(savedReturn);
 }catch(e){error(e.message);$("loadStatus").textContent=e.message;if(sharing){studentMode();document.body.classList.remove("loadingShared");document.body.classList.add("sharedFailed");$("progress").textContent="Không tải được đề";let box=$("question");box.replaceChildren();el("h3","Không mở được bài tập",box);el("p",e.message,box);let retry=el("button","Tải lại bài tập",box);retry.onclick=()=>location.reload();el("p","Hãy mở đúng link đầy đủ do giáo viên gửi.",box)}}})();

/* Install without forcing reload or caching exam pages/credentials. */
let installPrompt=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e});
function isInstalledApp(){return matchMedia("(display-mode: standalone)").matches||navigator.standalone===true}
function installHint(message){for(const id of ["installStatus","installVipStatus"]){const p=$(id);p.textContent=message;p.hidden=false}}
async function installLHM(){
 if(strictExamActive()){installHint("Nộp bài trước khi cài ứng dụng.");return}
 if(isInstalledApp()){installHint("Ứng dụng đã được mở từ màn hình chính.");return}
 if(installPrompt){const p=installPrompt;installPrompt=null;try{await p.prompt();const r=await p.userChoice;installHint(r.outcome==="accepted"?"Đã yêu cầu cài ứng dụng. Mở biểu tượng trên màn hình chính.":"Chưa cài. Có thể chọn lại trong menu trình duyệt.");return}catch{}}
 installHint(/iPhone|iPad|iPod/i.test(navigator.userAgent)?"Safari: Chia sẻ → Thêm vào màn hình chính. Hãy đăng ký VIP trong ứng dụng sẽ dùng.":"Menu ⋮ của Chrome/Samsung Internet → Cài đặt ứng dụng hoặc Thêm trang vào màn hình chính. Dùng đúng trình duyệt đã đăng ký.");
}
$("installApp").onclick=installLHM;$("installVipApp").onclick=installLHM;
window.addEventListener("appinstalled",()=>{installPrompt=null;installHint("Đã cài ứng dụng. Mở biểu tượng trên màn hình chính.")});
if("serviceWorker" in navigator){navigator.serviceWorker.register("lhm-sw.js",{scope:"./"}).catch(()=>{})}

/* V66 teacher viewport controls; student exam lock logic is unchanged. */
(function(){
 const b=$("bankFullscreen");if(!b)return;
 function update(){b.textContent=document.fullscreenElement?"⛶ Thoát toàn màn hình":"⛶ Toàn màn hình";b.setAttribute("aria-pressed",String(!!document.fullscreenElement))}
 b.onclick=async()=>{if(student||isSharedRoute())return;try{if(document.fullscreenElement){await document.exitFullscreen()}else if(document.documentElement.requestFullscreen){await document.documentElement.requestFullscreen()}else{error("Trình duyệt chưa hỗ trợ toàn màn hình. Trên máy tính có thể dùng F11.")}}catch{error("Không bật được toàn màn hình. Hãy thử F11 trên máy tính.")}};
 document.addEventListener("fullscreenchange",update);update();
})();
/* V68: direct ADMIN edit via separately deployed Cloudflare Worker. */
const latexWorker="https://lhm-latex-editor.lienminh102.workers.dev";
let directEdit=null,directBusy=false;
async function editorRequest(route,data){if(!canEdit())throw Error("Đăng nhập ADMIN trước.");const r=await fetch(latexWorker+"/api/editor/"+route,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+editorAdminSecret},body:JSON.stringify(data)});let j;try{j=await r.json()}catch{throw Error("Worker cập nhật chưa sẵn sàng.")}if(!r.ok)throw Error("HTTP "+r.status+": "+(j.error||"Không cập nhật được."));return j}
function directStatus(t){$("editStatus").textContent=t}

/* V73: identify the first complete question after an old merged block is repaired. */
function editorSourceMatch(blocks,original){
 const canonical=s=>String(s??"").replace(/\r\n/g,"\n").trim();
 const raw=canonical(original.raw),exact=blocks.filter(b=>canonical(b.raw)===raw);
 if(exact.length===1)return {index:blocks.indexOf(exact[0]),reason:"exact"};
 if(exact.length>1)return null;
 const masked=raw.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))+" ".repeat(m.length-m.indexOf("%")));
 const openings=[...masked.matchAll(/\\begin\s*\{(ex|bt)\}/g)];
 if(openings.length>1&&openings[0].index===0){
  const first=raw.slice(0,openings[1].index).trimEnd();
  const restored=first+"\n\\end{"+openings[0][1]+"}";
  const candidates=blocks.filter(b=>canonical(b.raw)===canonical(restored));
  if(candidates.length===1)return {index:blocks.indexOf(candidates[0]),reason:"split"};
 }
 return null;
}
function chooseDirect(index){if(!directEdit)return;const b=directEdit.blocks[index],previous=directEdit.selected;directEdit.selected=b||null;
 $("editOriginal").textContent=b?.raw||directEdit.ctx.original.raw;
 if(b){$("editText").value=b.raw;$("editLocation").textContent="Dòng "+b.line+" · "+b.kind+" · "+(b.sourceId||"Không có ID")}
 else{$("editLocation").textContent="Đang giữ bản nháp ban đầu · Chọn câu nguồn ở trên trước khi lưu";if(!$("editText").value.trim())$("editText").value=directEdit.ctx.original.raw}
 $("updateCode").disabled=!b;$("updateCode").textContent="💾 Lưu code & quay lại";$("directPreview").disabled=false;$("editText").disabled=false;$("checkEdit").disabled=false;$("copyEdit").disabled=false;setupAdminMode();
 if(!b){$("editText").parentElement.hidden=false;$("solutionOnlyPanel").hidden=true;$("directPreview").disabled=false}
}
async function loadDirect(){
 if(!editContext||directBusy)return;const ctx=editContext,typed=$("editText").value;directBusy=true;$("directLoad").disabled=true;$("updateCode").disabled=true;directStatus("Đang đọc nguồn mới nhất từ Worker...");
 try{const d=await readEditorSource(ctx);if(editContext!==ctx)return;directEdit={ctx,sha:d.sha,blocks:d.blocks,selected:null,worker:d.worker,workerError:d.workerError||""};$("editorBackend").textContent=d.worker?"Cloudflare đã kết nối · Có thể dùng AI máy chủ hoặc Gemini trực tiếp.":"Đang đọc GitHub dự phòng · Worker chưa xác thực: "+d.workerError+" · Nút lưu sẽ thử lại Worker, không yêu cầu token.";const select=$("directBlocks");select.replaceChildren(new Option("Chọn đúng câu trong nguồn main",""));d.blocks.forEach((q,i)=>select.add(new Option((i+1)+". Dòng "+q.line+" · "+q.kind+" · "+q.text.replace(/\s+/g," ").slice(0,110),String(i))));$("directPanel").hidden=false;const match=editorSourceMatch(d.blocks,ctx.original);if(match){select.value=String(match.index);chooseDirect(match.index);if(typed!==ctx.original.raw&&typed.trim()){if(match.reason==="exact")$("editText").value=typed;else $("originalDraftBackup").textContent=typed}
 directStatus(match.reason==="split"?"Đã nhận ra câu đầu tiên của khối cũ bị gộp. Nguồn main đã tách câu; chọn câu tiếp theo ở danh sách nếu muốn sửa câu đó.":"Đã khớp câu gốc. Sửa code, xem trước và bấm Cập nhật code.")}else{select.value="";chooseDirect(-1);if(typed.trim())$("editText").value=typed;directStatus("Nguồn đã thay đổi hoặc không khớp duy nhất. Bản nháp vẫn còn. Chọn đúng câu nguồn ở đầu cửa sổ trước khi cập nhật.")}}
 catch(e){directStatus("Chưa kết nối được Worker cập nhật: "+e.message+". Có thể dùng trình cập nhật dự phòng V67.")}
 finally{directBusy=false;$("directLoad").disabled=false}
}
function previewDirect(){if(!directEdit?.selected)return;let p=$("editPreview");p.replaceChildren();let raw=$("editText").value.trim(),q=C.parse(raw);if(q.length!==1||q[0].raw.trim()!==raw||/\\begin\s*\{(?:ex|bt)\}/.test(raw.replace(/^\\begin\s*\{(?:ex|bt)\}/,""))){p.textContent="Chỉ nhập một khối câu hỏi hợp lệ.";return}q=q[0];render(q.text,p,directEdit.ctx.f);q.options.forEach((o,i)=>{let row=el("div",undefined,p);el("b",(q.kind==="DS"?"abcd":"ABCD")[i]+". "+(o.correct?"✓ ":""),row);render(o.text,row,directEdit.ctx.f)});el("h4","Lời giải",p);render(q.solution,p,directEdit.ctx.f);typeset([p]);$("editPreview").hidden=false}
$("directLoad").onclick=loadDirect;$("directBlocks").onchange=()=>{const i=$("directBlocks").value===""?-1:Number($("directBlocks").value),old=directEdit?.selected,typed=$("editText").value;if(old&&typed.trim()!==old.raw.trim()){if(!confirm("Đổi câu nguồn? Bản đang sửa sẽ được giữ ở mục Bản nháp trước khi đổi câu.")){$("directBlocks").value=String(directEdit.blocks.indexOf(old));return}$("originalDraftBackup").textContent=typed}else if(!old&&typed.trim())$("originalDraftBackup").textContent=typed;chooseDirect(i)};$("directPreview").onclick=previewDirect;
$("updateCode").onclick=async()=>{if(!directEdit?.selected){await loadDirect();return}if(directBusy||!canEdit())return;const d=directEdit,original=d.selected.raw;let draft;try{draft=adminDraft();if(!["solution","ai-solution"].includes(adminEditMode)){draft=normalizeLatexOptions(draft);validateStrictQuestion(draft);$("editText").value=draft}validateAdminDraft(original,draft)}catch(e){directStatus(e.message);return}if(draft===original.trim()){directStatus("Nội dung đã trùng nguồn main; không tạo commit thừa. Có thể đóng cửa sổ hoặc tải lại ngân hàng.");$("bankResumeStatus").hidden=false;$("bankResumeStatus").textContent="Nội dung đã trùng main; không cần lưu lại.";if(norm(d.ctx.original.raw).trim()===norm(original).trim()){$("latexEditor").close();if(document.body.classList.contains("presenting")&&queue[pos]?.id===d.ctx.original.id&&queue[pos]?.fileId===d.ctx.original.fileId)await reveal(true)}return}directBusy=true;$("updateCode").disabled=true;$("directLoad").disabled=true;$("editText").disabled=true;directStatus("Đang lưu GitHub...");
 try{if(!d.worker){directStatus("Đang xác thực lại Worker và đối chiếu câu gốc…");const fresh=await editorRequest("read",{path:d.ctx.f.path});if(editContext!==d.ctx||directEdit!==d||!canEdit())throw Error("Phiên sửa đã thay đổi.");if(!fresh.sha||!Array.isArray(fresh.blocks))throw Error("Worker trả nguồn không hợp lệ.");const same=fresh.blocks.filter(b=>norm(b.raw).trim()===norm(original).trim());if(same.length!==1)throw Error("Nguồn đã thay đổi hoặc trùng câu. Bản nháp vẫn còn; cần đối chiếu lại trước khi lưu.");d.sha=fresh.sha;d.worker=true;$("editorBackend").textContent="Cloudflare đã xác thực và đối chiếu nguồn."; $("updateCode").textContent="💾 Cập nhật code";}const r=await editorRequest("update",{path:d.ctx.f.path,sha:d.sha,original,draft,sync:true,mode:adminEditMode,allowKindChange:adminEditMode==="replace"||adminEditMode==="ai-structure"});if(!/^[a-f0-9]{40}$/i.test(r.mainCommit||""))throw Error("Chưa nhận mã commit; kiểm tra nguồn trước khi lưu lại.");if(editContext!==d.ctx)return;if(r.published&&canEdit()){const card=[...$("questionList").querySelectorAll(".qcard")].find(n=>n.dataset.questionKey===key(d.ctx.original));showSavedSolutionOnCard(card,splitAdminBlock(draft),d.ctx.f)}recordBankSaved(d.ctx.f.path,draft,r.mainCommit,r.published,r.pagesCommit);directEdit=null;$("editCommitLink").href="https://github.com/pythonminh/luyen-de-vat-ly/commit/"+r.mainCommit;$("editCommitLink").hidden=false;directStatus(r.published?"Đã lưu GitHub và đồng bộ. Đang mở lại câu vừa sửa…":"Đã cập nhật main, chưa đồng bộ gh-pages: "+(r.publishError||"chưa thực hiện"));$("updateCode").disabled=true;$("returnEdited").hidden=false;if(r.published)await refreshAtEdited()}
 catch(e){directStatus("Chưa xác nhận lưu GitHub: "+e.message+" · Bản nháp vẫn còn. Nếu HTTP 403, kiểm tra ADMIN_SECRET của hai Worker phải trùng mã đăng nhập. Không cần nhập token vào website.");$("updateCode").disabled=false;$("editText").disabled=false}
 finally{directBusy=false;$("directLoad").disabled=false}
};
$("latexEditor").addEventListener("close",()=>{directEdit=null;$("directPanel").hidden=true;$("editPreview").hidden=true;$("editCommitLink").hidden=true;$("returnEdited").hidden=true;$("editText").disabled=false;$("updateCode").disabled=false});

/* V69 ADMIN review and AI drafts */
let adminEditMode="question",adminAiBusy=false;
const adminModeLabels={question:"Sửa câu hỏi",solution:"Sửa lời giải",replace:"Thay thế câu hỏi","ai-solution":"AI viết lại lời giải","ai-structure":"AI chuẩn hóa cấu trúc"};
function splitAdminBlock(raw){const s=String(raw||"").trim(),masked=C.clean(s);if((masked.match(/\\begin\s*\{(?:ex|bt)\}/g)||[]).length!==1||(masked.match(/\\end\s*\{(?:ex|bt)\}/g)||[]).length!==1)throw Error("Chỉ nhập đúng một khối ex hoặc bt. Nếu nguồn bị gộp, chọn câu riêng trên main.");const a=C.parse(s);if(a.length!==1||a[0].raw.trim()!==s)throw Error("Khối LaTeX chưa đầy đủ.");return a[0]}
function solutionReplace(raw,solution){let masked=raw.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))+" ".repeat(m.length-m.indexOf("%")));const c=C.command(masked,"loigiai");if(c){const g=C.group(masked,c.end);if(!g)throw Error("Lời giải gốc thiếu ngoặc. Dùng Sửa câu hỏi hoặc AI chuẩn hóa.");return raw.slice(0,c.start)+"\\loigiai{"+solution+"}"+raw.slice(g.end)}return raw.replace(/\\end\s*\{(ex|bt)\}\s*$/,"\\loigiai{"+solution+"}\n\\end{$1}")}
function adminDraft(){if(!directEdit?.selected)throw Error("Đọc và chọn câu gốc trên main trước.");return (adminEditMode==="solution"||adminEditMode==="ai-solution")?solutionReplace(directEdit.selected.raw,$("solutionOnlyText").value.trim()):$("editText").value.trim()}
function validateAdminDraft(original,draft){const p=splitAdminBlock(original),q=splitAdminBlock(draft);if(p.sourceId!==q.sourceId)throw Error("Không thay đổi ID nguồn.");if(!["replace","ai-structure"].includes(adminEditMode)&&p.kind!==q.kind)throw Error("Không đổi loại câu ở chế độ này.");if(q.kind!=="TL"&&!q.gradable)throw Error("Đáp án chưa hợp lệ.");if(!q.solution.trim())throw Error("Thiếu lời giải.");if(q.issues.some(x=>/Thiếu|Nhiều lệnh|thiếu dấu/.test(x)))throw Error(q.issues.join(" · "));return q}
function setupAdminMode(){if(!$("adminMode"))return;const b=directEdit?.selected;const sol=adminEditMode==="solution"||adminEditMode==="ai-solution";$("adminMode").textContent=adminModeLabels[adminEditMode]||"Sửa câu hỏi";$("solutionOnlyPanel").hidden=!sol;$("editText").parentElement.hidden=sol;$("adminAiPanel").hidden=!adminEditMode.startsWith("ai-");$("adminAiRun").disabled=!b||adminAiBusy;$("copyAiPrompt").disabled=!b;$("adminAiApply").disabled=true;$("adminAiOutput").value="";$("aiResultStatus").textContent="";$("directPreview").disabled=!b;if(b&&sol){try{$("solutionOnlyText").value=splitAdminBlock(b.raw).solution}catch{$("solutionOnlyText").value=""}}else $("solutionOnlyText").value=""}
/* V80: inline ADMIN solution editor; save to Worker without opening a dialog. */
let quickSolutionBusy=false;
function openQuickSolution(q,card){
 if(!canEdit()||student||isSharedRoute()||!q?.fileId||!card)return;
 const old=card.querySelector(".quickSolutionEditor");if(old){old.hidden=false;old.querySelector("textarea")?.focus();return}
 const f=files.get(q.fileId);if(!f){error("Không có tệp nguồn.");return}
 const p=el("div",undefined,card.querySelector(".adminQuestionTools")||card);p.className="quickSolutionEditor";
 el("strong","Sửa nhanh lời giải · ADMIN",p);
 el("p","Chỉ sửa phần lời giải LaTeX; giữ nguyên đề, đáp án và ID.",p).className="muted";
 const input=el("textarea",undefined,p);input.rows=10;input.spellcheck=false;input.value=q.solution||"";input.setAttribute("aria-label","Nội dung lời giải LaTeX");
 const actions=el("div",undefined,p);actions.className="actions";
 const save=el("button","💾 Lưu lời giải ngay",actions);save.type="button";save.className="primary";
 const preview=el("button","Xem trước",actions);preview.type="button";
 const cancel=el("button","Đóng",actions);cancel.type="button";
 const status=el("p","Sửa trực tiếp rồi bấm Lưu lời giải ngay.",p);status.setAttribute("role","status");
 const result=el("div",undefined,p);result.className="quickSolutionPreview";result.hidden=true;
 let done=false;const initial=input.value;
 function draftFor(raw){const a=splitAdminBlock(raw),d=solutionReplace(raw,input.value.trim()),b=splitAdminBlock(d);
  if(!b.solution.trim()||a.kind!==b.kind||a.sourceId!==b.sourceId||a.text!==b.text||a.answer!==b.answer||JSON.stringify(a.options)!==JSON.stringify(b.options)||b.issues.some(x=>/Thiếu|Nhiều lệnh|thiếu dấu/.test(x)))throw Error("Lời giải chưa hợp lệ hoặc làm thay đổi câu hỏi/đáp án.");
  return d}
 preview.onclick=()=>{try{if(!canEdit())throw Error("Phiên ADMIN đã hết hạn.");const b=splitAdminBlock(draftFor(q.raw));result.replaceChildren();render(b.solution,result,f);result.hidden=false;typeset([result]);status.textContent="Đã xem trước lời giải; chưa ghi GitHub."}catch(e){status.textContent=e.message}};
 cancel.onclick=()=>{if(quickSolutionBusy)return;if(!done&&input.value!==initial&&!confirm("Đóng bản nháp chưa lưu?"))return;p.remove()};
 save.onclick=async()=>{
  if(quickSolutionBusy||directBusy||done)return;if(!canEdit()){status.textContent="Phiên ADMIN hết hạn. Bản nháp còn ở đây; đăng nhập lại rồi lưu.";openAdminLogin();return}
  if(input.value.trim()===initial.trim()){status.textContent="Lời giải chưa thay đổi; không cần ghi lại.";return}
  let draft;try{draft=draftFor(q.raw)}catch(e){status.textContent=e.message;return}
  quickSolutionBusy=true;save.disabled=true;input.disabled=true;cancel.disabled=true;preview.disabled=true;
  const g=adminGeneration;rememberBankReturn(q);status.textContent="Đang đối chiếu nguồn main và xác thực Worker…";
  try{
   const source=await editorRequest("read",{path:f.path});
   if(g!==adminGeneration||!canEdit())throw Error("Phiên ADMIN đã thay đổi.");
   if(!source.sha||!Array.isArray(source.blocks))throw Error("Worker không trả nguồn hợp lệ.");
   const matches=source.blocks.filter(b=>norm(b.raw).trim()===norm(q.raw).trim());
   if(matches.length!==1)throw Error("Câu trên main đã đổi hoặc trùng. Hãy sao chép bản nháp rồi tải lại ngân hàng, không ghi đè.");
   draft=draftFor(matches[0].raw);
   status.textContent="Đang lưu lời giải và đồng bộ ngân hàng…";
   const r=await editorRequest("update",{path:f.path,sha:source.sha,original:matches[0].raw,draft,sync:true,mode:"solution",allowKindChange:false});
   if(!/^[a-f0-9]{40}$/i.test(r.mainCommit||""))throw Error("Chưa nhận được commit; kiểm tra nguồn trước khi thử lại.");
   done=true;recordBankSaved(f.path,draft,r.mainCommit,r.published,r.pagesCommit);
   if(!r.published){status.textContent="Đã lưu main nhưng chưa đồng bộ: "+(r.publishError||"chưa thực hiện")+". Không lưu lại lần nữa.";return}
   status.textContent="Đã lưu GitHub và đồng bộ.";
   if(g===adminGeneration&&canEdit()){showSavedSolutionOnCard(card,splitAdminBlock(draft),f);await refreshAtEdited()}
  }catch(e){status.textContent="Chưa xác nhận lưu: "+e.message+" · Bản nháp vẫn còn."}
  finally{quickSolutionBusy=false;save.disabled=done;input.disabled=done;cancel.disabled=false;preview.disabled=done}
 };
 const v=card.querySelector(".adminSolutionPreview");if(v)v.hidden=true;
 input.focus();p.scrollIntoView({block:"nearest"});
}
async function openAdminQuestion(q,mode,card){if(student||!q)return;if(!canEdit()){openAdminLogin();return}if(mode==="solution"&&card){openQuickSolution(q,card);return}if(mode==="view"&&card){if(!await verifyEditorAdmin())return;const p=card.querySelector(".adminSolutionPreview");if(!p)return;p.hidden=!p.hidden;if(p.hidden)return;p.replaceChildren();el("h4","Lời giải nguồn · ADMIN",p);el("b","Đáp án: "+(C.answer(q)||"Tự luận / chưa có"),p);if(q.solution)render(q.solution,p,files.get(q.fileId));else el("p","Chưa có lời giải nguồn.",p);if(q.issues?.length)el("p",q.issues.join(" · "),p).className="warning";const edit=el("button","✎ Sửa & lưu lời giải",p);edit.onclick=()=>openQuickSolution(q,card);typeset([p]);return}
 const pending=q.teacherDraft?q:null;adminEditMode=mode==="view"?"question":mode;rememberBankReturn(q);await editQuestionOnline(pending?pending.teacherDraft.original:q);if(!$("latexEditor").open||!editContext)return;setupAdminMode();await loadDirect();if(pending&&directEdit?.selected&&norm(directEdit.selected.raw).trim()===norm(pending.teacherDraft.source).trim()){$("editText").value=pending.raw;directStatus("Đã khôi phục bản đang chiếu. Bấm Lưu GitHub để cập nhật chính thức.")}}
$("adminAiRun").onclick=async()=>{if(!canEdit()||!directEdit?.selected||adminAiBusy)return;const d=directEdit,mode=adminEditMode;adminAiBusy=true;$("adminAiRun").disabled=true;$("adminAiApply").disabled=true;directStatus("Đang yêu cầu AI tạo bản nháp, chưa ghi GitHub...");try{const payload={path:d.ctx.f.path,sha:d.sha,original:d.selected.raw,mode,targetKind:$("adminTargetKind").value,instruction:$("adminAiInstruction").value.trim()};const r=await runConfiguredGemini(d,payload);if(d!==directEdit||mode!==adminEditMode)return;const out=$("adminAiOutput");out.value=String(r.draft||"");$("geminiPanel").hidden=true;try{out.value=validateGenerated(payload.original,r.draft,mode,payload.targetKind);$("adminAiApply").disabled=false;$("aiResultStatus").textContent="Gemini trả kết quả và kiểm tra cấu trúc đạt. Chưa lưu GitHub.";directStatus("AI đã trả bản nháp. Đọc kỹ trước khi lưu.");}catch(e){$("adminAiApply").disabled=true;$("aiResultStatus").textContent="Gemini đã trả kết quả nhưng chưa qua kiểm tra: "+e.message+". Bản nháp được giữ để sửa; chưa ghi GitHub.";directStatus($("aiResultStatus").textContent)}out.scrollIntoView({block:"nearest"});}catch(e){$("aiResultStatus").textContent="Chưa nhận được bản nháp: "+e.message;directStatus($("aiResultStatus").textContent)}finally{adminAiBusy=false;$("adminAiRun").disabled=!directEdit?.selected}};
function applyReviewedAI(){if(!canEdit()||student||adminAiBusy||directBusy)throw Error("ADMIN chưa sẵn sàng.");if(!directEdit?.selected)throw Error("Chưa chọn câu.");let draft=$("adminAiOutput").value;draft=validateGenerated(directEdit.selected.raw,draft,adminEditMode,$("adminTargetKind").value);$("adminAiOutput").value=draft;const q=validateAdminDraft(directEdit.selected.raw,draft);if(adminEditMode==="ai-solution")$("solutionOnlyText").value=q.solution;else $("editText").value=draft;previewAdmin();return true}
$("adminAiApply").onclick=()=>{try{applyReviewedAI();directStatus("Đã áp dụng bản nháp chuẩn hóa. Chưa ghi GitHub.")}catch(e){directStatus(e.message)}};
$("aiSaveFast").onclick=async()=>{if(directBusy||adminAiBusy)return;const b=$("aiSaveFast");b.disabled=true;try{applyReviewedAI();await $("updateCode").onclick()}catch(e){directStatus(e.message)}finally{b.disabled=false}};
$("normalizeNow").onclick=()=>{try{if(!canEdit()||!directEdit?.selected)throw Error("Chọn câu nguồn trước.");if(["solution","ai-solution"].includes(adminEditMode))throw Error("Chọn Sửa câu hỏi hoặc AI chuẩn hóa để sửa nhãn phương án.");const raw=$("adminAiOutput").value.trim()&&adminEditMode==="ai-structure"?$("adminAiOutput").value:$("editText").value;const next=reflowLatexProse(normalizeLatexOptions(raw));$("editText").value=next;if(adminEditMode==="ai-structure"){$("adminAiOutput").value=next;$("adminAiApply").disabled=false}try{validateStrictQuestion(next);previewAdmin();directStatus("Đã nối dòng văn bản bị ngắt và chuẩn hóa phương án. Giữ nguyên công thức, hình và các ý. Kiểm tra trước khi lưu.")}catch(e){directStatus(e.message)}}catch(e){directStatus(e.message)}};
function previewAdmin(){try{if(!canEdit())return;const q=directEdit?.selected?validateAdminDraft(directEdit.selected.raw,adminDraft()):splitAdminBlock($("editText").value),p=$("editPreview");p.replaceChildren();el("b","Đáp án: "+(C.answer(q)||"Tự luận"),p);render(q.text,p,editContext.f);q.options.forEach((o,i)=>{const r=el("div",undefined,p);el("b",(q.kind==="DS"?"abcd":"ABCD")[i]+". "+(o.correct?"✓ ":""),r);render(o.text,r,editContext.f)});el("h4","Lời giải",p);render(q.solution,p,editContext.f);p.hidden=false;typeset([p]);directStatus("Cấu trúc hợp lệ; cần giáo viên kiểm tra nội dung và đáp án.")}catch(e){directStatus(e.message)}}
$("directPreview").onclick=previewAdmin;
$("copyEdit").onclick=async()=>{try{if(!canEdit())return;const draft=directEdit?.selected?adminDraft():$("editText").value;await navigator.clipboard.writeText(draft);directStatus("Đã sao chép code.")}catch(e){directStatus(e.message)}};
$("checkEdit").onclick=()=>{previewAdmin()};
$("latexEditor").addEventListener("close",()=>{adminEditMode="question";$("editText").parentElement.hidden=false;$("adminAiOutput").value="";$("adminAiPanel").hidden=true;$("solutionOnlyPanel").hidden=true});

/* V70: preserve teacher work context across editor and bank publication. */
const bankReturnKey="lhm-bank-return-v70";
function rawFingerprint(raw){let h=2166136261,s=String(raw||"").replace(/\r\n/g,"\n").trim();for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return (h>>>0).toString(16)+":"+s.length}
function questionRef(q){if(!q)return null;if(q.teacherDraft)q=q.teacherDraft.original;const f=files.get(q.fileId);return {fileId:q.fileId,path:f?.path||"",id:q.id,sourceId:q.sourceId||"",fp:rawFingerprint(q.raw),variant:q.variant}}
function treeDetailKey(d){let parts=[];for(let n=d;n&&n.id!=="tree";n=n.parentElement){if(n.tagName==="DETAILS")parts.unshift(n.querySelector(":scope>summary>span")?.textContent||n.querySelector(":scope>summary")?.textContent||"")}return JSON.stringify(parts)}
function readBankReturn(){try{const s=JSON.parse(sessionStorage.getItem(bankReturnKey)||"null");return s&&s.version===1&&Date.now()-s.at<86400000?s:null}catch{return null}}
function writeBankReturn(s){try{sessionStorage.setItem(bankReturnKey,JSON.stringify(s))}catch{error("Không lưu được vị trí làm việc trên trình duyệt.")}}
function rememberBankReturn(q){if(student||isSharedRoute())return;const target=questionRef(q),presenting=document.body.classList.contains("presenting"),card=[...$("questionList").querySelectorAll(".qcard")].find(n=>n.dataset.questionKey===key(q));const prev=readBankReturn();if($("latexEditor").open&&prev&&prev.target?.fileId===target?.fileId&&prev.target?.id===target?.id)return;writeBankReturn({version:1,at:Date.now(),path:active?.path||target?.path||"",all:bankLessonAll,target,filters:Object.fromEntries(["questionSearch","kind","level","dang"].map(id=>[id,$(id).value])),validOnly:$("validOnly").checked,treeSearch:$("treeSearch").value,treeOpen:[...$("tree").querySelectorAll("details[open]")].map(treeDetailKey),treeScroll:$("sidebar").scrollTop,visible:$("questionList").querySelectorAll(".qcard").length,selected:rows.filter(x=>picked.has(key(x))).map(questionRef),scrollY:window.scrollY,cardTop:card?.getBoundingClientRect().top??null,presenting,queue:presenting?queue.map(questionRef):[],slideIndex:pos,slideScroll:$("slideScroll").scrollTop})}
function recordBankSaved(path,draft,commit,published,pagesCommit=null){let s=readBankReturn();if(!s)return;s.saved={path,fp:rawFingerprint(draft),commit,published:!!published,pagesCommit};s.at=Date.now();writeBankReturn(s)}
function refMatch(list,r,saved){if(!r)return null;const candidates=list.filter(q=>files.get(q.fileId)?.path===r.path||(!r.path&&q.fileId===r.fileId));const unique=xs=>xs.length===1?xs[0]:null;if(saved&&saved.path===r.path){const found=unique(candidates.filter(q=>rawFingerprint(q.raw)===saved.fp));if(found)return found}return unique(candidates.filter(q=>q.fileId===r.fileId&&q.id===r.id))||unique(candidates.filter(q=>rawFingerprint(q.raw)===r.fp))||(r.sourceId?unique(candidates.filter(q=>q.sourceId===r.sourceId)):null)}
async function restoreBankReturn(s){if(student||isSharedRoute()||!manifest||!s)return false;let f=manifest.files.find(f=>f.path===s.path)||manifest.files.find(f=>f.path===s.target?.path);if(!f){error("Không tìm thấy bài đã mở trong ngân hàng.");return false}
 $("treeSearch").value=s.treeSearch||"";treeRender();for(const d of $("tree").querySelectorAll("details"))d.open=(s.treeOpen||[]).includes(treeDetailKey(d));const treeBtn=[...$("tree").querySelectorAll("button[data-file]")].find(b=>b.dataset.file===f.id);for(let n=treeBtn?.parentElement;n&&n.id!=="tree";n=n.parentElement)if(n.tagName==="DETAILS")n.open=true;
 await openFile(f);if(s.all)await $("loadLesson").onclick();for(const [id,value] of Object.entries(s.filters||{})){if(!["questionSearch","kind","level","dang"].includes(id))continue;const el=$(id);if(el.tagName==="SELECT"&&![...el.options].some(o=>o.value===value))continue;el.value=value}$("validOnly").checked=!!s.validOnly;
 picked=new Set((s.selected||[]).map(r=>refMatch(rows,r,r.fileId===s.target?.fileId&&r.id===s.target?.id?s.saved:null)).filter(Boolean).map(key));
 const target=refMatch(rows,s.target,s.saved);bankRestoreLimit=Math.max(50,Math.min(rows.length,Number(s.visible)||50));filter();if(target&&!filtered.includes(target)){for(const id of ["questionSearch","kind","level","dang"])$(id).value="";$("validOnly").checked=false;bankRestoreLimit=Math.max(50,rows.indexOf(target)+1,Number(s.visible)||0);filter();$("loadStatus").textContent+=" · Đã mở rộng bộ lọc để hiển thị câu vừa sửa."}else if(target&&filtered.indexOf(target)>=(Number(s.visible)||50)){bankRestoreLimit=filtered.indexOf(target)+1;filter()}
 $("sidebar").scrollTop=Number(s.treeScroll)||0;
 if(s.presenting&&s.queue?.length){const all=rows.slice();const paths=[...new Set(s.queue.map(x=>x.path).filter(Boolean))];for(const path of paths){const entry=manifest.files.find(x=>x.path===path);if(entry&&!all.some(q=>q.fileId===entry.id)){try{all.push(...(await getFile(entry)).rows)}catch{}}}const qs=s.queue.map(r=>refMatch(all,r,r.fileId===s.target?.fileId&&r.id===s.target?.id?s.saved:null)).filter(Boolean);if(qs.length===s.queue.length){begin(qs);const t=refMatch(queue,s.target,s.saved);pos=t?queue.indexOf(t):Math.min(Math.max(0,Number(s.slideIndex)||0),queue.length-1);show();$("slideScroll").scrollTop=Number(s.slideScroll)||0;return true}}
 requestAnimationFrame(()=>{const card=target&&[...$("questionList").querySelectorAll(".qcard")].find(x=>x.dataset.questionKey===key(target));if(card){card.classList.add("justEditedQuestion");const top=typeof s.cardTop==="number"?Math.max(16,s.cardTop):100;window.scrollTo(0,Math.max(0,window.scrollY+card.getBoundingClientRect().top-top))}else window.scrollTo(0,Number(s.scrollY)||0)});return true
}
async function loadCommittedBank(saved){
 const commit=saved.pagesCommit,immutable=typeof commit==="string"&&/^[a-f0-9]{40}$/i.test(commit);
 const base=immutable?"https://raw.githubusercontent.com/pythonminh/luyen-de-vat-ly/"+commit+"/":"";
 const mr=await fetch(base+"bank-manifest.json?resume="+Date.now(),{cache:"no-store"});if(!mr.ok)throw Error("Không đọc được danh mục commit mới (HTTP "+mr.status+").");
 const m=await mr.json();if(!Array.isArray(m.files))throw Error("Danh mục commit không hợp lệ.");
 const f=m.files.find(x=>x.path===saved.path);if(!f||f.sourceCommit!==saved.commit)throw Error("Chưa đọc được đúng bản đã lưu. Không tự thay thế bằng bản cũ.");
 if(!/^[a-f0-9]{40}$/i.test(f.sha)||typeof f.id!=="string")throw Error("ID bản xuất bản không hợp lệ.");
 const fr=await fetch(base+"bank-src/"+f.sha+".tex",{cache:"no-store"});if(!fr.ok)throw Error("Không đọc được tệp mới (HTTP "+fr.status+").");
 const raw=await fr.text(),parsed=C.parse(raw).map(q=>({...q,fileId:f.id}));
 const matched=parsed.filter(q=>rawFingerprint(q.raw)===saved.fp);if(matched.length!==1)throw Error("Không xác định duy nhất câu vừa lưu trong bản xuất bản.");
 cache.set(f.id,{raw,rows:parsed});
 manifest=m;for(const x of [...(m.archive||[]),...m.files])files.set(x.id,x);
 return matched[0];
}
function showSavedSolutionOnCard(card,q,f){const p=card?.querySelector(".adminSolutionPreview");if(!p||!canEdit())return false;p.replaceChildren();p.hidden=false;el("h4","✓ Lời giải vừa lưu GitHub",p);el("b","Đáp án: "+(C.answer(q)||"Tự luận"),p);render(q.solution,p,f);typeset([p]);return true}
async function refreshAtEdited(){
 const s=readBankReturn();if(!s||student||isSharedRoute())return;const b=$("returnEdited");b.disabled=true;
 try{
  if(!s.saved?.published){directStatus("Nguồn main đã lưu nhưng ngân hàng chưa đồng bộ. Không hiển thị bản cũ như bản đã lưu.");return}
  const q=await loadCommittedBank(s.saved);
  $("latexEditor").close();
  const ok=await restoreBankReturn(s);
  if(!ok)throw Error("Đã lưu GitHub nhưng không khôi phục được vị trí.");
  if(s.presenting&&document.body.classList.contains("presenting")){
   const shownQuestion=queue[pos];if(shownQuestion&&shownQuestion.fileId===q.fileId&&shownQuestion.id===q.id){if(revealedMode!=="solution")await reveal(true)}else{begin([q]);if(revealedMode!=="solution")await reveal(true)}
  }else{
   const card=[...$("questionList").querySelectorAll(".qcard")].find(n=>n.dataset.questionKey===key(q));
   let targetCard=card;if(!targetCard&&canEdit()){const f=files.get(q.fileId);await openFile(f);bankRestoreLimit=Math.max(50,rows.length);filter();targetCard=[...$("questionList").querySelectorAll(".qcard")].find(n=>n.dataset.questionKey===key(q))}if(canEdit()){if(!showSavedSolutionOnCard(targetCard,q,files.get(q.fileId)))throw Error("Không tìm thấy thẻ câu vừa lưu.");targetCard.scrollIntoView({block:"center"});}
  }
  $("bankResumeStatus").hidden=false;$("bankResumeStatus").textContent="Đã lưu GitHub · Đã đồng bộ · Đã mở lại câu vừa sửa.";
 }catch(e){const msg="Đã lưu GitHub; chưa hiển thị lại được bản mới: "+e.message;directStatus(msg);$("bankResumeStatus").hidden=false;$("bankResumeStatus").textContent=msg}
 finally{b.disabled=false}
}
$("returnEdited").onclick=refreshAtEdited;
$("refreshEditedBank").onclick=async()=>{if(student||isSharedRoute())return;const q=document.body.classList.contains("presenting")?queue[pos]:rows.find(q=>picked.has(key(q)))||rows[0];if(q)rememberBankReturn(q);const s=readBankReturn();try{const r=await fetch("bank-manifest.json?fresh="+Date.now(),{cache:"no-store"});if(!r.ok)throw Error("Không tải được danh mục mới.");const m=await r.json();manifest=m;for(const f of [...(m.archive||[]),...m.files])files.set(f.id,f);if(s&&active)await restoreBankReturn(s);else treeRender();$("bankResumeStatus").hidden=false;$("bankResumeStatus").textContent="Đã đọc lại danh mục từ website. Nếu Pages chưa xuất bản commit mới, dữ liệu sẽ còn ở bản trước."}catch(e){error(e.message)}};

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
function fallbackMatching(list,original){const matches=list.filter(b=>norm(b.raw)===norm(original));return matches.length===1?matches[0]:null}

async function readEditorSource(ctx){
 try{return {...await editorRequest("read",{path:ctx.f.path}),worker:true}}
 catch(err){
 const response=await fetch("https://raw.githubusercontent.com/pythonminh/luyen-de-vat-ly/main/"+ctx.path,{cache:"no-store"});if(!response.ok)throw Error("Không đọc được nguồn GitHub: "+response.status);
 const raw=(await response.text()).replace(/\r\n/g,"\n"),p=splitBlocks(raw);
 return {sha:null,blocks:p.blocks,bad:p.bad,worker:false,workerError:String(err.message||err).slice(0,300)};
 }}
const norm=s=>String(s??"").replace(/\r\n/g,"\n");
function fallbackEditorDraft(){const d=directEdit;if(!d?.selected)throw Error("Chọn câu riêng trên main trước.");let draft=adminDraft();if(!["solution","ai-solution"].includes(adminEditMode)){draft=normalizeLatexOptions(draft);validateStrictQuestion(draft);$("editText").value=draft}validateAdminDraft(d.selected.raw,draft);rememberBankReturn(d.ctx.original);sessionStorage.setItem("lhm-code-draft-v1",JSON.stringify({path:d.ctx.f.path,original:d.selected.raw,draft,sourceId:d.selected.sourceId||"",index:d.ctx.original.id,fileId:d.ctx.f.id,allowKindChange:["replace","ai-structure"].includes(adminEditMode),mode:adminEditMode,quick:true}));location.assign(new URL("code-editor-v67.html?v=75#save",location.href).href)}
function copyAiPrompt(){if(!directEdit?.selected){directStatus("Chọn câu riêng trước.");return}const raw=directEdit.selected.raw,mode=adminEditMode==="ai-solution"?"Chỉ sửa lời giải, giữ nguyên đề và đáp án.":"Chuẩn hóa cấu trúc, kiểm tra đáp án và lời giải. Loại đích: "+$("adminTargetKind").value;const prompt="Hãy "+mode+" Giữ dữ kiện, ID, TikZ. Trả về đúng một khối LaTeX ex/bt, có loigiai, không kèm markdown. Không bịa số liệu.\n"+$("adminAiInstruction").value+"\n\n"+raw;navigator.clipboard.writeText(prompt).then(()=>directStatus("Đã sao chép yêu cầu AI. Có thể dán vào ChatGPT/Gemini, rồi dán code kết quả vào ô Bản nháp AI và bấm Áp dụng.")).catch(()=>directStatus("Không sao chép được. Hãy sao chép code thủ công."))}
$("copyAiPrompt").onclick=copyAiPrompt;
$("adminAiOutput").oninput=()=>{$("adminAiApply").disabled=!directEdit?.selected||!$("adminAiOutput").value.trim()};

/* V72: temporary ADMIN-only Gemini keys in an isolated sandbox. */
let geminiPending=null,geminiSequence=0;
const geminiFrame=$("geminiVaultFrame"),geminiOrigin="https://pythonminh.github.io";
function geminiPost(m){geminiFrame.contentWindow?.postMessage(m,"*")}
function geminiSettings(){if(!canEdit()){openAdminLogin();return}if(!geminiFrame.getAttribute("src"))geminiFrame.setAttribute("src","gemini-v72.html?v=98-vault");$("geminiPanel").hidden=false}
$("geminiConfigure").onclick=geminiSettings;
$("geminiHide").onclick=()=>{$("geminiPanel").hidden=true};
$("geminiMode").onchange=()=>{if($("geminiMode").value==="direct")geminiSettings()};
function directGemini(payload){return new Promise((resolve,reject)=>{if(!canEdit())return reject(Error("Đăng nhập ADMIN trước."));if(!geminiFrame.getAttribute("src")){geminiSettings();return reject(Error("Nhập Gemini key, chọn model rồi bấm AI tạo bản nháp."))}if(geminiPending)return reject(Error("Gemini đang xử lý một yêu cầu."));const id=++geminiSequence;geminiPending={id,resolve,reject,timer:setTimeout(()=>{if(geminiPending?.id===id){geminiPending=null;geminiPost({type:"cancel",id});reject(Error("Gemini quá thời gian chờ."))}},120000)};geminiPost({type:"generate",id,payload:{original:payload.original,mode:payload.mode,targetKind:payload.targetKind,instruction:payload.instruction}})})}
function validateGenerated(original,draft,mode,target){if(typeof draft!=="string"||draft.length>200000)throw Error("Bản nháp AI không hợp lệ.");if(mode==="ai-solution"){const t=draft.trim(),cmd=C.command(t,"loigiai"),g=cmd&&cmd.start===0?C.group(t,cmd.end):null;if(g&&t.slice(g.end).trim()==="")draft=solutionReplace(original,g.value.trim());}else draft=reflowLatexProse(normalizeLatexOptions(draft));const q=validateAdminDraft(original,draft);const p=splitAdminBlock(mode==="ai-solution"?original:normalizeLatexOptions(original));if(mode==="ai-solution"&&(q.kind!==p.kind||q.text!==p.text||q.answer!==p.answer||JSON.stringify(q.options)!==JSON.stringify(p.options)))throw Error("AI đã đổi đề hoặc đáp án; bản nháp bị từ chối.");if(mode==="ai-structure")validateStrictQuestion(draft);if(mode==="ai-structure"&&q.kind!==(target==="GIU"?p.kind:target))throw Error("AI trả sai loại câu yêu cầu.");if(/\\(?:write18|write|openout|read|input|include|catcode|csname|usepackage|documentclass|directlua|special|immediate|loop)\b/i.test(C.clean(draft)))throw Error("Bản nháp chứa lệnh TeX ngoài phạm vi câu hỏi.");return draft}
async function runConfiguredGemini(d,payload){
 if($("geminiMode").value!=="worker"){const r=await directGemini(payload);return {draft:r.draft}}
 $("geminiState").textContent="Đang kiểm tra Gemini trên Cloudflare…";
 try{
 const health=await fetch(latexWorker+"/health",{cache:"no-store",signal:AbortSignal.timeout(10000)});
 if(!health.ok)throw Error("Health HTTP "+health.status);
 const h=await health.json();if(!h.ready)throw Error("Worker chưa đủ cấu hình ADMIN/GitHub.");if(!h.aiReady)throw Error("Worker thiếu GEMINI_API_KEY hoặc GEMINI_MODEL.");
 $("geminiState").textContent="Cloudflare Gemini đã có cấu hình · Đang xác thực nguồn.";
 const fresh=await editorRequest("read",{path:payload.path});
 if(d!==directEdit||!canEdit()||d.selected?.raw!==payload.original)throw Error("Phiên sửa hoặc câu đang chọn đã thay đổi.");
 if(!fresh.sha||!Array.isArray(fresh.blocks))throw Error("Worker trả nguồn không hợp lệ.");
 const same=fresh.blocks.filter(q=>norm(q.raw).trim()===norm(payload.original).trim());
 if(same.length!==1)throw Error("Câu nguồn đã thay đổi hoặc bị trùng. Đọc lại câu nguồn trước khi tạo lời giải.");
 d.worker=true;d.sha=fresh.sha;d.workerError="";payload.sha=fresh.sha;
 $("editorBackend").textContent="Cloudflare đã xác thực và đối chiếu nguồn.";
 const r=await editorRequest("ai",payload);
 $("geminiState").textContent="Gemini trên Cloudflare đã phản hồi.";
 return {draft:r.draft}
 }catch(e){$("geminiState").textContent="Cloudflare: "+e.message;throw e}
}
window.addEventListener("message",ev=>{if(ev.source!==geminiFrame.contentWindow||ev.origin!=="null"||!ev.data||typeof ev.data!=="object")return;const m=ev.data;if(m.type==="ready"){$("geminiState").textContent="Bảng Gemini sẵn sàng · Nhập key và tải model.";return}if(m.type==="state"){$("geminiState").textContent=String(m.text||"").slice(0,250);return}if(m.type==="progress"&&geminiPending?.id===m.id){directStatus(String(m.text||"").slice(0,250));return}if(m.type==="result"&&geminiPending?.id===m.id){const p=geminiPending;clearTimeout(p.timer);geminiPending=null;if(!canEdit())p.reject(Error("Phiên ADMIN hết hạn."));else if(m.ok)p.resolve({draft:m.draft});else p.reject(Error(String(m.error||"Gemini không trả kết quả.").slice(0,300)))}});
function forgetGemini(){if(geminiPending){clearTimeout(geminiPending.timer);geminiPending.reject(Error("Đã đóng phiên Gemini."));geminiPending=null}geminiPost({type:"clear"});geminiFrame.removeAttribute("src");geminiFrame.src="about:blank";geminiFrame.removeAttribute("src");$("geminiPanel").hidden=true;$("geminiState").textContent="Chưa cấu hình Gemini."}
$("adminLogout").addEventListener("click",forgetGemini);
$("latexEditor").addEventListener("close",()=>{if(geminiPending){clearTimeout(geminiPending.timer);geminiPost({type:"cancel",id:geminiPending.id});geminiPending.reject(Error("Đã đóng cửa sổ sửa."));geminiPending=null}});
setInterval(()=>{if(!canEdit()&&geminiFrame.hasAttribute("src"))forgetGemini()},30000);

/* V74: teacher-only projection of explicitly approved edits, never shared as an unpublished version. */
$("applyToBoard").onclick=async()=>{
 if(!canEdit()||student||isSharedRoute()||directBusy||adminAiBusy)return;
 try{if(!directEdit?.selected)throw Error("Chọn đúng câu nguồn trước.");const d=directEdit,draft=adminDraft(),q=validateAdminDraft(d.selected.raw,draft),original=d.ctx.original;
 const selectedMatch=editorSourceMatch(d.blocks,original);if(!selectedMatch||d.blocks[selectedMatch.index]!==d.selected)throw Error("Câu đang sửa khác câu đã mở. Lưu GitHub rồi chọn câu mới để chiếu.");
 if(!confirm("Chiếu bản đã duyệt ngay? Bản này chưa ghi GitHub, không thể gửi link cho học sinh đến khi lưu và đồng bộ."))return;
 const preview={...original,...q,id:original.id,fileId:original.fileId,dang:original.dang,teacherDraft:{original,source:d.selected.raw,sameStem:q.text===original.text&&JSON.stringify(q.options)===JSON.stringify(original.options)}};
 const isBoard=document.body.classList.contains("presenting"),cur=queue[pos];
 if(isBoard&&cur&&cur.fileId===original.fileId&&cur.id===original.id&&cur.variant===undefined){queue[pos]=preview;delete answers[key(cur)];delete checkedState[key(cur)];$("latexEditor").close();show()}
 else{$("latexEditor").close();begin([preview])}
 await reveal(true);
 }catch(e){directStatus(e.message)}
};

/* Normalize option labels without touching mathematical content or solution. */
/* V83: reflow only ordinary PDF-wrapped prose, not LaTeX structures. */
function reflowLatexProse(raw){
 const lines=String(raw??"").replace(/\r\n/g,"\n").split("\n"),out=[];
 let nested=0,math="",previousSafe=false;
 const boundary=/^(?:\\|[{}[\]}]|(?:[a-dA-D]\s*[.)]|[1-9]\d*\s*[.)]|Bước\s+\d+|Kết luận\s*:|Nhận xét\s*:|Áp dụng\s*:))/i;
 for(const line of lines){
  const t=line.trim(),before=nested,mathBefore=math;
  const commented=line.includes("%");
  const code=commented?line.slice(0,line.indexOf("%")):line;
  for(const m of code.matchAll(/\\(begin|end)\s*\{([^{}]+)\}|\\[\[\]()]|(?<!\\)\$\$|(?<!\\)\$/g)){
   if(m[1]){if(!["ex","bt"].includes(m[2]))nested=Math.max(0,nested+(m[1]==="begin"?1:-1));continue}
   const k=m[0];if(math){if(k===math)math="";}else if(k==="\\[")math="\\]";else if(k==="\\(")math="\\)";else if(k==="$"||k==="$")math=k;
  }
  const safe=!!t&&!commented&&!before&&!nested&&!mathBefore&&!math&&!boundary.test(t)&&!/\\(?:begin|end|verb|lstinline|par|newline|linebreak|item|itemch|itemchoice|choiceTF|choice|shortans|loigiai|immini|includegraphics|resizebox)(?![A-Za-z])/.test(t)&&!/(?:\\\\(?:\[[^\]]*\])?|\\)\s*$/.test(t);
  if(previousSafe&&safe)out[out.length-1]=out[out.length-1].trimEnd()+" "+t;
  else out.push(line);
  previousSafe=safe;
 }
 return out.join("\n");
}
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

$("checkSaveWorker").onclick=async()=>{if(!canEdit())return;const p=$("saveWorkerStatus");p.textContent="Đang kiểm tra Worker lưu GitHub…";try{const r=await fetch(latexWorker+"/health",{cache:"no-store",signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error("HTTP "+r.status);const v=await r.json();if(!v.ready)throw Error("Thiếu secret hoặc cấu hình");if(Number(v.version)<76){p.textContent="Worker đã phản hồi nhưng cần deploy mã V76 để tự mở lại bản vừa lưu.";return}if(editContext){const x=await editorRequest("read",{path:editContext.f.path});if(!x.sha)throw Error("Worker không trả SHA nguồn.");p.textContent="Worker đã xác thực ADMIN và đọc GitHub thành công. Quyền ghi sẽ được xác minh khi lưu."}else p.textContent="Worker sẵn sàng (V"+v.version+"). Quyền ghi sẽ được xác minh khi lưu."}catch(e){p.textContent="Chưa xác nhận Worker sẵn sàng: "+e.message}};


/* V87: ADMIN prompt for Gemini video generation; website does not render video. */
let videoQuestions=[];
const videoFastRules="# PROMPT V102 – HOẠT HÌNH 2D NHANH & CHÍNH XÁC\nTạo MP4 hoạt hình 2D giáo dục, ưu tiên tốc độ, dung lượng nhỏ và chính xác. Nhân vật 2D thầy Minh 43 tuổi bám ảnh gốc, giữ nhận diện; không Chibi, không trẻ hóa.\nHD 1280×720, 16:9, 24 fps; vector 2D ít chuyển động, tái sử dụng nền, nhân vật, đạo cụ. Không 3D, không hiệu ứng nặng, keyframe đơn giản. Nếu có FFmpeg: H.264 yuv420p, preset fast/veryfast, CRF 23–25, AAC, faststart; kiểm tra chữ rõ.\n## Quy trình\n1. Mở đầu 3–5 giây, thầy giới thiệu tình huống.\n2. Hiện nguyên văn đề, đầy đủ hình và phương án.\n3. Phân tích bằng sơ đồ khoa học 2D đúng.\n4. Giải từng bước.\n5. Casio nếu cần.\n6. Chốt đáp án và phương pháp.\n7. Tổng hợp tĩnh.\n8. Outro, thầy tiến về camera bằng 2–3 keyframe, bàn tay che khung rồi chuyển đen; nếu khó dựng đúng, chuyển đen mềm.\nCâu dễ 45–60 giây, khó 90–120 giây hoặc dài hơn nếu cần.\n## Yêu cầu sư phạm\nHiện nguyên văn đề, đủ phương án, hình gốc, TikZ, bảng, đồ thị; giữ đủ lâu để đọc. Giải từng bước: công thức, điều kiện, biến đổi, thay số, đơn vị, kết quả. TN khoanh sau giải; TLN ô đáp án đúng định dạng và cách làm tròn; tự luận đủ ý. Đúng/Sai: từng ý a–d nguyên văn, giải độc lập, ít nhất 5 giây phân tích thực chất mỗi ý, kết luận sau kiểm chứng, chỉ rõ sai ở đâu.\nCasio khi cần: bàn phím cố định, LCD lớp chữ riêng, từng phím bấm cập nhật đúng ký tự; chỉ hiện kết quả sau dấu bằng, giữ ít nhất 3 giây, không bịa chuỗi phím. Giọng nam tiếng Việt trưởng thành, rõ ràng. Chữ, công thức, số liệu dựng bằng lớp văn bản/LaTeX riêng.\nMỗi câu có công thức cần nhớ, lưu ý phương pháp, khung tĩnh đồng thời đề đầy đủ và lời giải hoàn chỉnh: trái khoảng 45%, phải 55%, giữ ít nhất 3 giây, Đúng/Sai ít nhất 5 giây. Nếu dài, thêm cảnh chi tiết, không ép chữ nhỏ. Kiểm tra từng cảnh, dựng lại nếu mặt/tay/đạo cụ sai. Không cắt mất bước giải.\n";
const videoStoryRules="# PROMPT V100 – TRUYỆN TRANH ĐỘNG THẦY MINH\nTạo MP4 Motion Comic, truyện tranh màu chuyển động nhẹ, giáo dục Toán/Vật lí. Nhân vật trưởng thành 43 tuổi bám ảnh gốc; không Chibi, không trẻ hóa, không đổi nhân vật.\nHD 1280×720, 16:9, 24 fps; nét rõ, biểu cảm tự nhiên, tái sử dụng mẫu nhân vật/bối cảnh/đạo cụ. Chỉ đổi khung, pan/zoom nhẹ, ô thoại, mũi tên. Không 3D, không sinh ảnh mới mỗi frame, không nhép môi phức tạp.\n## Kịch bản\n1. Học sinh gặp tình huống liên quan bài và hỏi thầy (3–5 giây).\n2. Thầy giới thiệu dụng cụ/mô hình phù hợp.\n3. Hiện đầy đủ đề và hình gốc.\n4. Thầy trò trao đổi, khám phá bản chất, phân tích dữ kiện.\n5. Giải từng bước bằng sơ đồ/đồ thị chính xác.\n6. Casio khi cần.\n7. Học sinh hiểu bài, thầy chốt đáp án và phương pháp.\n8. Tổng hợp đề và lời giải, Outro riêng. Cảnh kết 3–4 khung tranh: tiến gần camera, cười nhẹ, bàn tay che khung, chuyển đen.\nHội thoại tiếng Việt ngắn, tự nhiên, ô thoại dùng lớp văn bản riêng. Mỗi ý Đúng/Sai có khung riêng. Câu dễ 45–60 giây, khó 90–120 giây hoặc dài hơn nếu cần.\n## Yêu cầu sư phạm\nHiện nguyên văn đề, đủ phương án, hình gốc, TikZ, bảng, đồ thị; giữ đủ lâu để đọc. Giải từng bước: công thức, điều kiện, biến đổi, thay số, đơn vị, kết quả. TN khoanh sau giải; TLN ô đáp án đúng định dạng và cách làm tròn; tự luận đủ ý. Đúng/Sai: từng ý a–d nguyên văn, giải độc lập, ít nhất 5 giây phân tích thực chất mỗi ý, kết luận sau kiểm chứng, chỉ rõ sai ở đâu.\nCasio khi cần: bàn phím cố định, LCD lớp chữ riêng, từng phím bấm cập nhật đúng ký tự; chỉ hiện kết quả sau dấu bằng, giữ ít nhất 3 giây, không bịa chuỗi phím. Giọng nam tiếng Việt trưởng thành, rõ ràng. Chữ, công thức, số liệu dựng bằng lớp văn bản/LaTeX riêng.\nMỗi câu có công thức cần nhớ, lưu ý phương pháp, khung tĩnh đồng thời đề đầy đủ và lời giải hoàn chỉnh: trái khoảng 45%, phải 55%, giữ ít nhất 3 giây, Đúng/Sai ít nhất 5 giây. Nếu dài, thêm cảnh chi tiết, không ép chữ nhỏ. Kiểm tra từng cảnh, dựng lại nếu mặt/tay/đạo cụ sai. Không cắt mất bước giải.\n";
const videoReelCommonV110="## V110 – VỞ VIẾT TAY ĐỘNG: QUY TẮC CHUNG\nXuất MP4 dọc 9:16, 1080×1920, 30 fps, H.264/AAC, một câu một clip. Tối ưu YouTube Shorts, TikTok, Facebook Reels. Vùng an toàn tham khảo trái 100 px, phải 200 px, trên 180 px, dưới 350 px; điều chỉnh theo giao diện thực tế. Mọi nội dung quan trọng, hình và thương hiệu nằm trong vùng an toàn. Chữ 44–52 px trở lên, công thức từ 48 px; chia trang nếu dài, không ép chữ nhỏ. Thời lượng ưu tiên đủ giải, không bắt buộc dưới 60 giây; câu dễ khoảng 60–90 giây, câu khó dài hơn. Không cần ảnh chân dung, không bắt buộc hiệu ứng che ống kính.\n\n## CHỮ VIẾT TAY GIÁO VIÊN\nChữ viết tay tiếng Việt đẹp, ngay ngắn, rõ dấu. Ưu tiên Patrick Hand, Kalam hoặc font tương đương sau khi kiểm tra đủ glyph tiếng Việt; nếu thiếu dấu dùng font hỗ trợ tiếng Việt. Dựng chữ bằng lớp văn bản thực, công thức bằng LaTeX/SVG chính xác; không dùng AI tạo ảnh tự vẽ chữ. Nét viết xuất hiện từ trái sang phải theo cụm chữ hoặc dòng công thức, đồng bộ lời giảng, giữ nguyên khi viết xong. Dấu bằng thẳng hàng; phân số, căn, số mũ, vectơ, đơn vị, dấu phẩy thập phân đúng chuẩn. Đầu bút tùy chọn, không che chữ. Không hiện kết quả trước phép tính.\n\n## BỐN VÙNG RIÊNG\nA. ĐỀ BÀI: nhãn xanh dương đậm, nền xanh rất nhạt hoặc gạch chân; chữ mực tối. Môn học • lớp • chủ đề • số câu. Hiện nguyên văn đề, đủ A/B/C/D hoặc a/b/c/d, yêu cầu TLN/tự luận, bảng, hình gốc/TikZ ngay khi đọc đề. Không hiện đáp án hoặc gợi ý sớm.\nB. HÌNH VẼ: nhãn cam, vùng đủ lớn, không chồng lên chữ. Hình gốc hiện trước lúc học sinh tự làm; sau khoảng dừng vẽ lại từng nét hoặc chú thích trực tiếp, tô nổi dữ kiện cần xét. Dùng SVG/vector/TikZ chính xác: trục, đơn vị, mốc, đường gióng, điểm, phương chiều vectơ, tỉ lệ tương đối. Kẻ đường thẳng như thước, đường tròn như compa; vẽ trục rồi mốc, đường biểu diễn, đường gióng. Đồ thị li độ/độ dịch chuyển xanh dương, vận tốc đỏ, gia tốc tím. Hình học, bảng biến thiên, mô hình khoa học đúng bản chất. Không bịa điểm hoặc dữ kiện; nếu thiếu hình gốc chỉ dựng phần xác định được và ghi “Sơ đồ minh họa từ dữ kiện”; thiếu hình thiết yếu thì yêu cầu bổ sung. Bài không cần hình có thể dùng bảng/sơ đồ dữ kiện hữu ích hoặc bỏ vùng hình.\nC. BÀI GIẢI: nhãn xanh lá, chữ xanh đậm/đen; công thức trọng tâm gạch chân hoặc khung xanh dương, bẫy và lưu ý mực đỏ, đáp án khoanh xanh lá. Dữ kiện → đổi đơn vị nếu cần → công thức và điều kiện → biến đổi → thay số → kết quả có đơn vị → kết luận. Viết từng dòng theo lời giảng. Không trộn đề với giải, không che hình.\nD. GHI NHỚ: nhãn riêng, nền vàng kem/xanh lá nhạt; công thức, điều kiện, lỗi dễ sai, cách tính nhanh có căn cứ và đáp án. Không thay lời giải. Chia trang theo từng phần nếu nội dung dài, giữ số câu nhất quán.\n\n## ĐỌC CHẬM RÃI – TỐC ĐỘ ƯU TIÊN\nGiọng nam tiếng Việt trưởng thành khoảng 43 tuổi, ấm áp, điềm đạm như giáo viên giảng trực tiếp; phát âm rõ dấu, số, đơn vị và công thức. Nhịp đọc tham khảo 100–120 từ/phút đối với văn xuôi, chậm hơn khi đọc công thức, số liệu, đoạn khó; không ép cứng tốc độ. Không tăng tốc âm thanh, không nuốt chữ, không nói dồn, không đọc nhanh để vừa thời lượng. Ngắt tự nhiên 0,5–1 giây giữa câu, 1–2 giây sau dữ kiện quan trọng/công thức/phép tính mới; dành thêm thời gian cho hình vẽ và kết quả để học sinh theo kịp. Viết xong từng dòng rồi giữ đủ lâu để đọc. Không chuyển cảnh khi chưa đọc và giải thích xong. Nhạc nền nhẹ, không lấn giọng. Không tự nhận giọng tổng hợp là giọng thật. Nếu thời lượng không đủ, kéo dài video thay vì tăng tốc đọc.\n\n## DỪNG 3 GIÂY SAU KHI ĐỌC ĐỀ\nSau khi đọc xong toàn bộ đề, giữ đề + hình gốc + phương án tĩnh ít nhất 3 giây, không zoom/cuộn/chuyển cảnh, không đọc lời giải, không lộ công thức hoặc đáp án. Hiện “Em hãy tự làm bài trước khi xem lời giải!” và “Có thể nhấn dừng video để suy nghĩ thêm.” Đếm ngược nhỏ 3 → 2 → 1, mỗi số 1 giây, không che đề. MP4 vẫn phát bình thường; người xem dùng nút tạm dừng của nền tảng, không giả nút tương tác. Đề dài chia trang đọc rõ, giữ đủ dữ kiện và hình để học sinh chủ động dừng, không thu nhỏ chữ.\n\n## TRÌNH TỰ PHÂN CẢNH\n1. ĐỌC ĐỀ: vào thẳng đề, hiện nguyên văn và hình gốc, đọc rõ ràng, đủ nội dung.\n2. TỰ SUY NGHĨ: giữ tĩnh ít nhất 3 giây sau khi đọc xong, đếm ngược.\n3. VẼ HÌNH / PHÂN TÍCH: vẽ từng nét, làm nổi dữ kiện, đọc chậm từng mốc; nếu không cần hình, phân tích dữ kiện.\n4. BÀI GIẢI: viết và giải thích từng bước, ngắt nghỉ phù hợp, chốt sau kiểm chứng.\n5. GHI NHỚ / ĐÁP ÁN: khoanh hoặc ghi kết quả, nêu phương pháp và lỗi dễ sai.\n6. TỔNG HỢP: đề, hình, lời giải đầy đủ giữ tĩnh ít nhất 3 giây, Đúng/Sai ít nhất 5 giây; chia trang nếu dài để học sinh dừng/chụp màn hình.\n7. OUTRO riêng sau tổng hợp. Không tính thời gian đọc đề, đếm ngược, Outro vào thời lượng giải. Không hy sinh độ rõ hoặc tốc độ đọc vì giới hạn clip.\n\n## QUY ĐỊNH TỪNG LOẠI CÂU\nTN đủ A/B/C/D, chỉ khoanh xanh phương án đúng sau giải. Đúng/Sai: từng ý a–d nguyên văn, ít nhất 5 giây phân tích thực chất mỗi ý (không tính đọc đề), kết luận sau kiểm chứng, đúng xanh/sai đỏ, chỉ rõ sai ở đâu; bảng tổng kết ít nhất 5 giây. TLN: có đơn vị trong phép tính, giải thích làm tròn, ô ĐÁP ÁN GHI PHIẾU đúng định dạng. Tự luận đủ từng yêu cầu và lập luận.\nCasio chỉ khi cần: ClassWiz cố định, LCD lớp chữ riêng, từng phím cập nhật đúng ký tự, chỉ hiện kết quả sau dấu bằng, giữ ít nhất 3 giây; không bịa thao tác, không che công thức. Bài đơn giản tính trực tiếp trên vở.\n\n## OUTRO THƯƠNG HIỆU BẮT BUỘC\nCảnh riêng sau tổng hợp, khoảng 6–9 giây hoặc lâu hơn để đọc chậm rõ, giữ nền vở, nét viết tay hiện từng dòng, hình sách/bút nhẹ. Không nhấp nháy, không che lời giải. Hiện chính xác:\nLỚP HỌC THẦY MINH\nTOÁN – VẬT LÍ THPT\nHiểu bản chất – Vững phương pháp\nZalo: 0946111107\n#LophocThayMinh\nTên lớp và Zalo lớn nhất, giữ số điện thoại tĩnh ít nhất 3 giây trong vùng an toàn. Giọng nam đọc chậm rõ “Lớp học Thầy Minh. Liên hệ Zalo: không chín bốn sáu, một một một, một không bảy.” Nhạc kết nhẹ, chuyển tối tự nhiên. Không bịa lịch học, học phí hoặc cam kết điểm. Chân trang cảnh học tập: #LophocThayMinh • Zalo: 0946111107. Nếu dùng ảnh chân dung, chỉ dùng ảnh tham chiếu đã cung cấp, không đổi nhận diện.\n\n## KIỂM TRA\nGiữ nguyên đề, ID, thứ tự, dữ kiện, hình gốc/TikZ, bảng, phương án. Kiểm tra phép tính độc lập; nguồn mâu thuẫn phải báo rõ, không sửa âm thầm. Kiểm tra đủ dấu tiếng Việt, công thức, đồ thị, phân vùng, khoảng dừng 3 giây, không lộ đáp án, chữ không chồng/tràn, vùng an toàn, tốc độ đọc chậm và đồng bộ, tổng hợp và Outro đúng Zalo. Nếu không hỗ trợ xuất MP4, nêu giới hạn và cung cấp timeline, lời thoại, hình vector, phương án dựng khả thi; không báo đã xuất khi chưa có.\n";
const videoReelWaterRules="# PROMPT V107 – SỔ TAY MÀU NƯỚC | V110 VỞ VIẾT TAY ĐỘNG\nInfographic 2D dọc, giấy trắng kẻ ngang mờ, gáy lò xo trái, viền gỗ ấm mỏng, ba bút màu ngoài mép phải. Nền và đạo cụ cố định, nội dung trực tiếp trên giấy, không viền nặng. Chữ viết tay mềm mại nhưng rõ dấu. ĐỀ BÀI xanh dương, HÌNH VẼ cam, BÀI GIẢI xanh lá, GHI NHỚ nền vàng kem/xanh nhạt. Minh họa màu nước hòa nền giấy; trục, số liệu, đồ thị và vectơ dùng lớp vector chính xác. Hiện tượng vật lí chuyển động đúng quy luật; vẽ từng nét, highlight nhẹ. Không dùng tranh màu nước thay hình khoa học.\n"+videoReelCommonV110;
const videoReelGridRules="# PROMPT V108 – VỞ Ô LY | V110 VỞ VIẾT TAY ĐỘNG\nInfographic 2D dọc như vở giáo viên ghi bài. Giấy trắng ô ly xanh nhạt, lề đỏ trái, viền gỗ mỏng; bút, thước, tẩy ngoài mép. Nền cố định, ô ly mờ, chữ viết tay ngay ngắn thẳng hàng. ĐỀ BÀI xanh dương, HÌNH VẼ cam, BÀI GIẢI xanh lá, GHI NHỚ nền vàng kem/xanh nhạt. Hình vẽ từng nét như bút, thước, compa; đường gióng và vectơ xuất hiện đúng thời điểm. Công thức LaTeX rõ nét, dấu bằng thẳng hàng, phân số và đơn vị đúng. Không slideshow cứng nhắc, không zoom giật.\n"+videoReelCommonV110;
function isReelVideo(style){return style==="reel-water"||style==="reel-grid"}
function validVideoStyle(style){return ["lecture","story","fast","reel-water","reel-grid"].includes(style)?style:"lecture"}
function videoAllowed(){return canEdit()&&!student&&!isSharedRoute()}
function refreshVideoButtons(){
 const a=$("videoPicked"),b=$("videoCurrent");
 if(a){a.hidden=!videoAllowed();a.disabled=!pickedQuestions().length}
 if(b){b.hidden=!videoAllowed()||!queue[pos];b.disabled=!queue[pos]}
}
function videoParts(qs,limit,byKind){
 const parts=[];
 for(let i=0;i<qs.length;i++){
  const q=qs[i],p=parts[parts.length-1];
  if(!p||p.items.length>=limit||(byKind&&p.kind!==q.kind))parts.push({kind:q.kind,items:[],start:i+1});
  parts[parts.length-1].items.push(q);
 }
 return parts;
}
const videoTeacherReference="assets/thay-minh-reference.webp";
function teacherReferenceRules(style){return "## ẢNH THAM CHIẾU BẮT BUỘC – THẦY MINH 43 tuổi\nẢnh chuẩn: thay-minh-reference.webp\nhttps://pythonminh.github.io/luyen-de-vat-ly/assets/thay-minh-reference.webp\nƯu tiên ảnh gốc 1086×1448 đính kèm trực tiếp. Nếu không đọc được ảnh, yêu cầu đính kèm, không tự chọn người khác. Dùng một mẫu nhận diện cố định xuyên suốt; giữ đúng đường nét khuôn mặt, độ tuổi, tóc, mắt, mũi, miệng, tông da, áo sơ mi sáng màu sọc mảnh. Không trẻ hóa, làm đẹp quá mức, đổi người hoặc trang phục. Ảnh chân dung không thể hiện toàn thân; dựng vóc dáng trưởng thành tự nhiên khi cần. Giữ nền đen, ánh sáng gốc ở cảnh chân dung; khi cần lớp học/phòng thí nghiệm, giữ nhất quán bối cảnh, ánh sáng, màu sắc.\nPhong thái trí thức, chững chạc, điềm đạm, tự tin, gần gũi; ánh mắt tập trung, nụ cười nhẹ, cử chỉ vừa phải. Không tạo dáng thời trang, lắc lư, nháy mắt, cường điệu, méo mặt/tay, thừa thiếu ngón, vật xuyên tay. Không tự nhận giọng tổng hợp là giọng thật.\nLập timeline từng cảnh: thời lượng, hành động, đạo cụ, lời thoại, lớp chữ/công thức, điểm chuyển. Không che đề, hình, công thức. Kiểm tra phép tính độc lập; nếu nguồn mâu thuẫn, báo rõ, không sửa âm thầm; thiếu hình thiết yếu thì yêu cầu bổ sung. Giữ nguyên dữ kiện, thứ tự, ID nguồn.\nHeader: Lớp học thầy Minh • Zalo: 0946 1111 07. Outro riêng: LỚP HỌC THẦY MINH – TOÁN & VẬT LÍ THPT • Zalo: 0946 1111 07. Không bịa lịch học, học phí, cam kết điểm.\nCảnh che ống kính chỉ một lần cuối mỗi video, sau tổng hợp và Outro đủ thời lượng. Không chen vào phần giải. Nếu chuyển động làm sai mặt/tay, giảm chuyển động hoặc chuyển đen mềm. Nếu không hỗ trợ xuất MP4, cung cấp timeline, lời thoại và phương án dựng khả thi; không báo đã xuất.\n"+"\n\n"}
function makeVideoPrompt(qs,limit,byKind,lookup,style="lecture"){
 const labels={TN:"Trắc nghiệm nhiều lựa chọn",DS:"Đúng / Sai",TLN:"Trả lời ngắn",TL:"Tự luận"};
 const parts=videoParts(qs,isReelVideo(style)?1:limit,byKind);
 const topic=[...new Set(qs.map(q=>{const f=lookup(q.fileId);return [f?.subject,f?.grade,f?.lesson,q.dang].filter(Boolean).join(" · ")}))].join(" | ");
 const mode=qs.length===1?"[CHẾ ĐỘ 1 CÂU] Câu nguồn "+(qs[0].id||"1")+" · Tạo một video chuyên sâu, vào đề ngay trong 3–5 giây.":"[CHẾ ĐỘ NHIỀU CÂU] "+qs.length+" câu · "+parts.length+" video. Giải đúng thứ tự, không gộp hoặc bỏ câu.\n"+parts.map((p,i)=>"Phần "+(i+1)+": Câu "+p.start+"–"+(p.start+p.items.length-1)+(byKind?" · "+(labels[p.kind]||p.kind):"")).join("\n");
 const rules=["# PROMPT V99 – THẦY MINH CHÂN THỰC 4K\nTạo video MP4 giải chi tiết Toán/Vật lí, phim tài liệu khoa học cinematic photorealistic. Ưu tiên 4K 3840×2160, 16:9, 30 fps nếu công cụ xuất thật hỗ trợ; nếu không Full HD hoặc HD. Camera cố định ở cảnh giáo viên, ánh sáng mềm, độ sâu trường ảnh nhẹ, không rung/zoom giật. Mô hình khoa học chân thực đúng nguyên lí, 3D khi phù hợp.\n## Phân cảnh\n1. Thầy nhẹ nhàng cầm dụng cụ liên quan bài, quan sát và giới thiệu trong 3–5 giây; nếu không cần dụng cụ, chỉ bảng/sơ đồ.\n2. Hiện đề đầy đủ, chưa lộ đáp án.\n3. Phân tích hiện tượng, dữ kiện và bản chất bằng mô hình đúng câu.\n4. Giải chi tiết từng bước.\n5. Bấm Casio nếu cần.\n6. Chốt đáp án, phương pháp.\n7. Khung tổng hợp tĩnh đầy đủ.\n8. Outro, thầy bước đĩnh đạc về camera, nhìn thẳng, cười nhẹ, lòng bàn tay che ống kính, chuyển đen tự nhiên. Một cú máy cố định khoảng 4–7 giây.\nKhông giới hạn thời lượng làm mất lời giải.\n## Yêu cầu sư phạm\nHiện nguyên văn đề, đủ phương án, hình gốc, TikZ, bảng, đồ thị; giữ đủ lâu để đọc. Giải từng bước: công thức, điều kiện, biến đổi, thay số, đơn vị, kết quả. TN khoanh sau giải; TLN ô đáp án đúng định dạng và cách làm tròn; tự luận đủ ý. Đúng/Sai: từng ý a–d nguyên văn, giải độc lập, ít nhất 5 giây phân tích thực chất mỗi ý, kết luận sau kiểm chứng, chỉ rõ sai ở đâu.\nCasio khi cần: bàn phím cố định, LCD lớp chữ riêng, từng phím bấm cập nhật đúng ký tự; chỉ hiện kết quả sau dấu bằng, giữ ít nhất 3 giây, không bịa chuỗi phím. Giọng nam tiếng Việt trưởng thành, rõ ràng. Chữ, công thức, số liệu dựng bằng lớp văn bản/LaTeX riêng.\nMỗi câu có công thức cần nhớ, lưu ý phương pháp, khung tĩnh đồng thời đề đầy đủ và lời giải hoàn chỉnh: trái khoảng 45%, phải 55%, giữ ít nhất 3 giây, Đúng/Sai ít nhất 5 giây. Nếu dài, thêm cảnh chi tiết, không ép chữ nhỏ. Kiểm tra từng cảnh, dựng lại nếu mặt/tay/đạo cụ sai. Không cắt mất bước giải.\n","CHẾ ĐỘ XUẤT VIDEO ĐÃ CHỌN:\n"+mode,"CHỦ ĐỀ: "+(topic||"Theo câu hỏi nguồn")];
 const source=parts.map((p,i)=>"=== PHẦN "+(i+1)+" ===\n"+p.items.map((q,j)=>{
  const f=lookup(q.fileId),n=qs.length===1?(q.id||"1"):p.start+j;
  const opts=(q.options||[]).map((o,k)=>(q.kind==="DS"?"abcd":"ABCD")[k]+") "+o.text).join("\n");
  const a=q.kind==="TN"?(q.options||[]).map((o,k)=>o.correct?"ABCD"[k]:"").filter(Boolean).join(", "):q.kind==="DS"?(q.options||[]).map((o,k)=>"abcd"[k]+": "+(o.correct?"ĐÚNG":"SAI")).join("; "):q.answer;
  const head="CÂU "+n+" · "+(labels[q.kind]||q.kind)+" · Số câu trong tệp: "+(q.id||"không có")+" · ID nguồn: "+(q.sourceId||q.id||"không có")+"\nTệp nguồn: "+(f?.path||"không có");
  const content="Đề bài:\n"+(q.text||"")+(opts?"\n"+opts:"")+"\nĐáp án nguồn: "+(a||"Tự luận / chưa có đáp án")+"\nLời giải nguồn:\n"+(q.solution||"Chưa có lời giải; cần giải và kiểm tra.");
  return head+"\n"+content+(q.variant===undefined&&q.raw?"\nLaTeX gốc (bao gồm TikZ nếu có):\n"+q.raw:"");
 }).join("\n\n")).join("\n\n");
 if(isReelVideo(style))return (style==="reel-water"?videoReelWaterRules:videoReelGridRules)+"\nCHẾ ĐỘ XUẤT: "+qs.length+" câu · "+qs.length+" clip dọc riêng, giải theo thứ tự nguồn.\nCHỦ ĐỀ: "+(topic||"Theo câu hỏi nguồn")+"\n\nDỮ LIỆU CÂU HỎI:\n"+source;
 if(style==="fast")return teacherReferenceRules(style)+videoFastRules+"\nCHẾ ĐỘ XUẤT: "+mode.replace("Tạo một video chuyên sâu","Tạo một video 2D gọn theo độ khó")+"\nCHỦ ĐỀ: "+(topic||"Theo câu hỏi nguồn")+"\n\nDỮ LIỆU CÂU HỎI:\n"+source;
 if(style==="story")return teacherReferenceRules(style)+videoStoryRules+"\nCHẾ ĐỘ XUẤT: "+mode.replace("Tạo một video chuyên sâu","Tạo một video truyện tranh động theo độ khó")+"\nCHỦ ĐỀ: "+(topic||"Theo câu hỏi nguồn")+"\n\nDỮ LIỆU CÂU HỎI:\n"+source;
 return teacherReferenceRules(style)+rules.join("\n\n")+"\n\nDỮ LIỆU CÂU HỎI:\n"+source;
}
function rebuildVideoPrompt(){
 if(!videoAllowed()||!videoQuestions.length)return;
 const n=videoQuestions.length,from=Math.max(1,Math.min(n,Math.trunc(Number($("videoFrom").value)||1))),to=Math.max(from,Math.min(n,Math.trunc(Number($("videoTo").value)||n)));
 const qs=videoQuestions.slice(from-1,to),limit=Math.max(1,Math.min(100,Math.trunc(Number($("videoPartSize").value)||10))),byKind=$("videoByKind").checked;
 $("videoFrom").value=from;$("videoTo").value=to;
 const style=validVideoStyle($("videoStyle").value),reel=isReelVideo(style);
 $("videoPartSize").disabled=reel;$("videoByKind").disabled=reel;
 if($("videoTeacherReference"))$("videoTeacherReference").style.display=reel?"none":"flex";
 if($("videoReelInfo"))$("videoReelInfo").hidden=!reel;
 $("videoPromptText").value=makeVideoPrompt(qs,limit,byKind,id=>files.get(id),style);
 $("videoPromptStatus").textContent=qs.length+" câu · "+videoParts(qs,reel?1:limit,byKind).length+" video dự kiến · "+(style==="reel-water"?"Reel màu nước V110 · 9:16 · đọc chậm · dừng 3s":style==="reel-grid"?"Reel ô ly V110 · 9:16 · đọc chậm · dừng 3s":style==="fast"?"Hoạt hình 2D nhanh V102":style==="story"?"Truyện tranh động V100":"Bài giảng V99")+" · Tổng hợp đề + lời giải cuối câu · Chưa dựng MP4.";
}
function openVideoPrompt(qs,style="lecture"){
 if(!videoAllowed()||!qs.length||!$("videoPromptDialog"))return;
 videoQuestions=qs.slice();$("videoStyle").value=validVideoStyle(style);const n=qs.length;
 $("videoFrom").max=n;$("videoTo").max=n;$("videoFrom").value=1;$("videoTo").value=n;
 $("videoGroupOptions").hidden=n===1;$("videoPartSize").value=10;$("videoByKind").checked=true;
 rebuildVideoPrompt();$("videoPromptDialog").showModal();
}
if($("videoPromptDialog")){
 $("videoPicked").onclick=()=>openVideoPrompt(orderedQuestions(pickedQuestions()));
 $("videoCurrent").onclick=()=>{if(queue[pos])openVideoPrompt([queue[pos]])};
 for(const id of ["videoFrom","videoTo","videoPartSize","videoByKind","videoStyle"])$(id).onchange=rebuildVideoPrompt;
 if($("videoTeacherPreview")){$("videoTeacherPreview").src=videoTeacherReference;$("videoTeacherPreview").onerror=()=>{$("videoTeacherReferenceStatus").textContent="Chưa tải được ảnh. Hãy mở liên kết ảnh hoặc dùng ảnh gốc."}}
 if($("videoTeacherView"))$("videoTeacherView").onclick=()=>{if(videoAllowed())window.open(videoTeacherReference,"_blank","noopener,noreferrer")};
 if($("videoTeacherDownload"))$("videoTeacherDownload").onclick=()=>{if(!videoAllowed())return;const a=document.createElement("a");a.href=videoTeacherReference;a.download="thay-minh-reference.webp";document.body.append(a);a.click();a.remove();$("videoTeacherReferenceStatus").textContent="Ảnh đã được yêu cầu tải xuống; chọn tệp này trong Gemini."};
 if($("videoTeacherCopy"))$("videoTeacherCopy").onclick=async()=>{if(!videoAllowed())return;try{if(!navigator.clipboard?.write||typeof ClipboardItem!=="function")throw Error("Clipboard ảnh không hỗ trợ");const img=$("videoTeacherPreview");if(!img.complete||!img.naturalWidth)throw Error("Ảnh chưa tải");const canvas=document.createElement("canvas");canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext("2d").drawImage(img,0,0);await navigator.clipboard.write([new ClipboardItem({"image/png":new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Không tạo được ảnh PNG")),"image/png"))})]);$("videoTeacherReferenceStatus").textContent="Đã sao chép ảnh. Dán ảnh vào Gemini trước, rồi sao chép lệnh và dán tiếp."}catch{$("videoTeacherReferenceStatus").textContent="Không sao chép được ảnh trên trình duyệt này. Dùng nút Tải ảnh Thầy Minh."}};
 $("videoPromptClose").onclick=()=>$("videoPromptDialog").close();
 $("videoPromptDialog").addEventListener("close",()=>{videoQuestions=[];$("videoPromptText").value=""});
 $("videoCopy").onclick=async()=>{if(!videoAllowed())return;try{await navigator.clipboard.writeText($("videoPromptText").value);$("videoPromptStatus").textContent=isReelVideo($("videoStyle").value)?"Đã sao chép lệnh Reel dọc + đề + lời giải. Mở Gemini rồi dán lệnh; không cần đính kèm chân dung.":"Đã sao chép lệnh + đề + lời giải + hướng dẫn ảnh cố định. Trong Gemini, đính kèm ảnh Thầy Minh rồi dán lệnh."}catch{$("videoPromptText").focus();$("videoPromptText").select();$("videoPromptStatus").textContent="Hãy nhấn Ctrl+C để sao chép."}};
 if($("videoGemini"))$("videoGemini").onclick=()=>{if(!videoAllowed())return;window.open("https://gemini.google.com/app","_blank","noopener,noreferrer")};
 $("videoDownload").onclick=()=>{if(!videoAllowed())return;const u=URL.createObjectURL(new Blob([$ ("videoPromptText").value],{type:"text/plain;charset=utf-8"})),a=document.createElement("a");a.href=u;a.download=$("videoStyle").value==="reel-water"?"LHM-reel-so-tay-mau-nuoc-V110.txt":$("videoStyle").value==="reel-grid"?"LHM-reel-o-ly-V110.txt":$("videoStyle").value==="fast"?"LHM-video-2D-nhanh-V102.txt":$("videoStyle").value==="story"?"LHM-truyen-tranh-V100.txt":"LHM-lenh-tao-video-V99.txt";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
}
