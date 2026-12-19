"use strict";
const WordImport=(()=>{
const W="http://schemas.openxmlformats.org/wordprocessingml/2006/main",M="http://schemas.openxmlformats.org/officeDocument/2006/math",R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const esc=s=>String(s).replace(/[\\{}#$%&_~^]/g,c=>({"\\":"\\textbackslash{}","{":"\\{","}":"\\}","#":"\\#","$":"\\$","%":"\\%","&":"\\&","_":"\\_","~":"\\textasciitilde{}","^":"\\textasciicircum{}"})[c]);
const kids=n=>Array.from(n?.children||[]),ch=(n,k)=>kids(n).find(x=>x.localName===k),attr=(n,k)=>n?.getAttributeNS(M,k)||n?.getAttributeNS(W,k)||n?.getAttribute(k)||"",desc=(n,k)=>Array.from(n.getElementsByTagNameNS("*",k));
const decode=(s,tokens)=>String(s).split(/(⟦LHM\d+⟧)/g).map(x=>/^⟦LHM\d+⟧$/.test(x)?tokens[Number(x.slice(4,-1))]??esc(x):esc(x)).join("");
// Conservative formatting of explicit quantities with SI units in ordinary Word text.
// No conversion of values, labels, or prose; existing LaTeX/embedded math tokens stay intact.
function quantityText(s){
 const re=/(?<![\p{L}\p{N}.,])([+−-]?\d+(?:[,.]\d+)?)([ \u00a0\u202f]+)(°\s*C|(?:km\/h|m\/s²|m\/s\^2|m\/s|cm\/s|mm\/s|kg\/m³|kg\/m\^3|J\/\(kg\.K\)|kHz|MHz|GHz|Hz|kPa|MPa|Pa|atm|kJ|MJ|mJ|kW|MW|mW|mV|kV|mA|μA|µA|mT|μT|µT|mm|cm|dm|km|ms|μs|µs|ns|kg|mg|mL|mol|rad|Wb|N|J|W|V|A|T|K|m|s|g|L|Ω))(?![\p{L}\p{N}\/^²³])/gu;
 let out="",i=0;for(const m of s.matchAll(re)){out+=esc(s.slice(i,m.index));const num=m[1].replace("−","-").replace(",", "{,}");let unit=m[3];let u=unit.startsWith("°")?"^{\\circ}\\mathrm{C}":"\\,\\mathrm{"+unit.replace(/\^?([²³])/g,(_,n)=>n==="²"?"^{2}":"^{3}").replace(/\^([23])/g,"^{$1}").replace(/[μµ]/g,"\\mu ").replace(/Ω/g,"\\Omega ")+"}";out+="$"+num+u+"$";i=m.index+m[0].length}return out+esc(s.slice(i))
}
const decodeQuestion=(s,tokens)=>String(s).split(/(⟦LHM\d+⟧)/g).map(x=>/^⟦LHM\d+⟧$/.test(x)?tokens[Number(x.slice(4,-1))]??esc(x):quantityText(x)).join("");
function archive(buf){const d=new DataView(buf),b=new Uint8Array(buf),dec=new TextDecoder(),map=new Map();let end=-1,sum=0;
 if(b.length<22||b.length>50*1024*1024)throw Error("DOCX không hợp lệ hoặc lớn hơn 50 MB.");
 for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===b.length){end=i;break}
 if(end<0||d.getUint16(end+4,true)||d.getUint16(end+6,true))throw Error("Không đọc được gói DOCX.");
 let count=d.getUint16(end+10,true),p=d.getUint32(end+16,true);if(count>4000||p>=end)throw Error("Gói DOCX vượt giới hạn.");
 for(let i=0;i<count;i++){if(p+46>end||d.getUint32(p,true)!==0x02014b50)throw Error("ZIP lỗi.");
 const flags=d.getUint16(p+8,true),method=d.getUint16(p+10,true),size=d.getUint32(p+20,true),plain=d.getUint32(p+24,true),nl=d.getUint16(p+28,true),xl=d.getUint16(p+30,true),cl=d.getUint16(p+32,true),off=d.getUint32(p+42,true);
 if(p+46+nl+xl+cl>end||off+30>p||d.getUint32(off,true)!==0x04034b50||flags&1||![0,8].includes(method))throw Error("ZIP mã hóa hoặc không hỗ trợ.");
 const name=dec.decode(b.subarray(p+46,p+46+nl)),start=off+30+d.getUint16(off+26,true)+d.getUint16(off+28,true);
 if(start+size>p||plain>30*1024*1024||(sum+=plain)>120*1024*1024||map.has(name))throw Error("Gói DOCX vượt giới hạn hoặc trùng tệp.");
 map.set(name,{method,plain,data:b.subarray(start,start+size)});p+=46+nl+xl+cl}
 return map}
async function unzip(map,name){const e=map.get(name);if(!e)return null;if(!e.method){if(e.data.length!==e.plain)throw Error("ZIP lỗi kích thước.");return e.data}
 if(!globalThis.DecompressionStream)throw Error("Cần Chrome/Edge phiên bản mới.");
 const reader=new Blob([e.data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),chunks=[];let len=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;len+=value.length;if(len>e.plain)throw Error("Giải nén vượt giới hạn.");chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
 if(len!==e.plain)throw Error("ZIP lỗi kích thước.");const b=new Uint8Array(len);let p=0;for(const a of chunks){b.set(a,p);p+=a.length}return b}
function xml(a){if(!a)throw Error("Thiếu XML Word.");const s=new TextDecoder().decode(a);if(/<!DOCTYPE|<!ENTITY/i.test(s))throw Error("XML không an toàn.");const d=new DOMParser().parseFromString(s,"application/xml");if(d.getElementsByTagName("parsererror").length)throw Error("XML Word lỗi.");return d}
function math(n,w){const k=n.localName,v=x=>ch(n,x)?math(ch(n,x),w):"",all=()=>kids(n).filter(x=>!x.localName.endsWith("Pr")).map(x=>math(x,w)).join("");
 if(k==="t"){const m={"α":"\\alpha ","β":"\\beta ","Δ":"\\Delta ","θ":"\\theta ","λ":"\\lambda ","μ":"\\mu ","π":"\\pi ","ρ":"\\rho ","ω":"\\omega ","×":"\\times ","·":"\\cdot ","−":"-","≤":"\\le ","≥":"\\ge ","∞":"\\infty ","∑":"\\sum ","∫":"\\int "};return Array.from(n.textContent).map(c=>m[c]??esc(c)).join("")}
 if(["oMath","oMathPara","r","e","num","den","deg","sub","sup","lim","fName"].includes(k))return all();if(k.endsWith("Pr"))return "";
 if(k==="f")return "\\frac{"+v("num")+"}{"+v("den")+"}";
 if(k==="sSup"||k==="sSub"||k==="sSubSup")return "{"+v("e")+"}"+(k!=="sSup"?"_{"+v("sub")+"}":"")+(k!=="sSub"?"^{"+v("sup")+"}":"");
 if(k==="rad")return "\\sqrt"+(v("deg")?"["+v("deg")+"]":"")+"{"+v("e")+"}";
 if(k==="d"){const p=ch(n,"dPr"),l=attr(ch(p,"begChr"),"val")||"(",r=attr(ch(p,"endChr"),"val")||")",del=x=>x==="{"?"\\{":x==="}"?"\\}":x;return "\\left"+del(l)+" "+kids(n).filter(x=>x.localName==="e").map(x=>math(x,w)).join("\\mid ")+"\\right"+del(r)}
 if(k==="nary"){const c=attr(ch(ch(n,"naryPr"),"chr"),"val")||"∫",ops={"∫":"\\int","∑":"\\sum","∏":"\\prod"};if(!ops[c])w.add("Toán tử OMML đặc biệt cần đối chiếu.");return (ops[c]||esc(c))+"_{"+v("sub")+"}^{"+v("sup")+"} "+v("e")}
 if(k==="func")return v("fName")+" "+v("e");if(k==="limLow"||k==="limUpp")return "\\mathop{"+v("e")+"}"+(k==="limLow"?"_":"^")+"{"+v("lim")+"}";
 if(k==="m")return "\\begin{matrix}"+kids(n).filter(x=>x.localName==="mr").map(x=>math(x,w)).join("\\\\")+"\\end{matrix}";
 if(k==="mr")return kids(n).filter(x=>x.localName==="e").map(x=>math(x,w)).join("&");
 w.add("Công thức OMML chưa hỗ trợ: "+k+". Đối chiếu Word gốc.");return "\\underbrace{"+all()+"}_{\\text{kiểm tra}}"}
async function readWord(file){const original=new Uint8Array(await file.arrayBuffer()),map=archive(original.buffer),doc=xml(await unzip(map,"word/document.xml")),w=new Set(),tokens=[],images=new Map(),rels=new Map(),lines=[];let mathCount=0,legacyConverted=0,legacyFailed=0,legacyLatex=0,legacyBlank=0;const converted=new Map(),legacyNames=new Set(),equations=new Map(),formulaIssues=new Map();
 const rel=await unzip(map,"word/_rels/document.xml.rels");if(rel)for(const n of desc(xml(rel),"Relationship")){if(n.getAttribute("TargetMode")==="External")continue;const path=n.getAttribute("Target")||"",parts=[];for(const a of (path.startsWith("/")?path.slice(1):"word/"+path).split("/")){if(a==="..")parts.pop();else if(a&&a!==".")parts.push(a)}rels.set(n.getAttribute("Id"),parts.join("/"))}
 const token=v=>"⟦LHM"+(tokens.push(v)-1)+"⟧";
 async function image(n){const rid=n.getAttributeNS(R,"embed")||n.getAttributeNS(R,"id"),path=rels.get(rid);if(!path||!map.has(path)){w.add("Có hình thiếu nguồn.");return token("\\textbf{[Hình cần bổ sung]}")}
 let ext=path.split(".").pop().toLowerCase();const width=Number((n.parentElement?.getAttribute("style")||"").match(/(?:^|;)width:([\d.]+)pt/i)?.[1])||0;
 let bytes=await unzip(map,path),legacy=ext==="wmf",obj=n.parentNode;while(obj&&obj.localName!=="object"&&obj.localName!=="p")obj=obj.parentNode;const oleObj=obj?.localName==="object"?desc(obj,"OLEObject")[0]:null,olePath=oleObj?rels.get(oleObj.getAttributeNS(R,"id")):null,mathObj=!!oleObj&&/equation|mathtype|dsmt/i.test(oleObj.getAttribute("ProgID")||"");let reason="",latex=null;
 if(legacy||mathObj){if(legacy)try{if(!equations.has(path))equations.set(path,WordMTEF.latex(bytes));latex=equations.get(path)}catch(e){reason=e.message}if(!latex&&olePath&&map.has(olePath))try{if(!equations.has(olePath))equations.set(olePath,WordMTEF.oleLatex(await unzip(map,olePath)));latex=equations.get(olePath)}catch(e){reason=e.message}if(latex){legacyLatex++;mathCount++;return token("$"+latex+"$")}}
 if(legacy){try{if(!converted.has(path))converted.set(path,await WordLegacy.png(bytes,width));bytes=converted.get(path);ext="png";legacyConverted++}catch(e){let blank=false;if(e.message==="WMF trống"){try{const p=WordMTEF.extract(bytes);blank=!!p&&WordMTEF.parse(p).length===0}catch{}}if(blank){legacyBlank++;return " "}legacyFailed++;w.add("Có ảnh WMF chưa chuyển được; giữ ảnh nguồn để kiểm tra.")}}
 const name="images/hinh-"+(images.size+1)+"."+(/^[a-z0-9]{1,5}$/.test(ext)?ext:"bin");if(!/^(png|jpe?g|gif|webp|bmp)$/.test(ext))w.add("Ảnh "+ext+" cần kiểm tra/chuyển PNG.");images.set(name,bytes);if(legacy||mathObj)legacyNames.add(name);if(mathObj||legacy)formulaIssues.set(name,reason||"Chưa có dữ liệu LaTeX trong nguồn; ảnh vẫn được giữ.");
 return token("\\includegraphics[width="+(legacy&&width?Math.min(450,width).toFixed(1)+"pt":"0.75\\linewidth")+"]{"+name+"}")}
 async function para(n){let text="",marks=[];const append=(t,u)=>{const a=text.length;text+=t;if(u&&t.trim())marks.push([a,text.length])};async function walk(x,u=false){const k=x.localName;if(x.namespaceURI===M&&(k==="oMath"||k==="oMathPara")){mathCount++;append(token("$"+math(x,w)+"$"),u);return}
 if(k==="r"&&x.namespaceURI===W){const p=ch(x,"rPr"),a=ch(p,"u");u=!!a&&!["none","false","0"].includes(attr(a,"val"));if(ch(p,"rStyle")&&!a)w.add("Có style Word; kiểm tra gạch chân kế thừa.")}
 if(k==="t"&&x.namespaceURI===W){append(x.textContent,u);return}if(k==="tab"){append("    ",u);return}if(k==="br"||k==="cr"){append("\n",u);return}
 if(k==="blip"||k==="imagedata"){append(await image(x),u);return}
 if(k==="object"||k==="OLEObject")w.add("Có MathType/OLE cũ; công thức đọc được chuyển trực tiếp sang LaTeX, đối chiếu Word gốc.");
 if(["rPr","pPr","del","instrText"].includes(k))return;for(const c of kids(x))await walk(c,u)}await walk(n);return {text,marks}}
 const body=desc(doc,"body")[0];if(!body)throw Error("Word trống.");
 if(desc(body,"numPr").length)w.add("Có đánh số tự động; kiểm tra số câu và nhãn phương án.");
 if(desc(body,"ins").length||desc(body,"del").length)w.add("Có Track Changes; đối chiếu bản gốc.");
 for(const n of kids(body)){if(n.localName==="p"){const p=await para(n);let at=0;for(const t of p.text.split("\n")){lines.push({text:t,marks:p.marks.map(([a,b])=>[Math.max(0,a-at),Math.min(t.length,b-at)]).filter(([a,b])=>b>a)});at+=t.length+1}}
 else if(n.localName==="tbl"){const rs=[];for(const tr of kids(n).filter(x=>x.localName==="tr")){const row=[];for(const tc of kids(tr).filter(x=>x.localName==="tc")){const ps=[];for(const p of kids(tc).filter(x=>x.localName==="p"))ps.push((await para(p)).text);row.push(ps.join(" "))}rs.push(row)}
 // Recognize only an explicit two-column true/false answer table, with all four labeled rows.
 const isDS=rs.length===5&&rs.every(v=>v.length===2)&&/^Phát\s+biểu$/iu.test(rs[0][0].trim())&&/^(?:Đ\s*[–-]\s*S|Đúng\s*[\/–-]\s*Sai)$/iu.test(rs[0][1].trim())&&rs.slice(1).every((v,i)=>new RegExp("^"+ "abcd"[i]+"[.)]\\s*","i").test(v[0].trim())&&/^(?:Đ|D|S|Đúng|Sai)$/iu.test(v[1].trim()));
 if(isDS){for(const [statement,key] of rs.slice(1))lines.push({text:statement.trim()+" ["+(/^(Đ|D|Đúng)$/iu.test(key.trim())?"Đúng":"Sai")+"]",marks:[]});w.add("Đã đọc đủ 4 nhận định và đáp án từ bảng Đ/S của Word.");continue}
 const cols=Math.max(1,...rs.map(x=>x.length));lines.push({text:token("\\begin{tabular}{"+"l".repeat(cols)+"}\n"+rs.map(row=>Array.from({length:cols},(_,i)=>decode(row[i]||"",tokens)).join(" & ")).join(" \\\\\n")+"\n\\end{tabular}"),marks:[]});w.add("Bảng Word: cần kiểm tra ô gộp và bảng đáp án.")}
 else if(n.localName!=="sectPr")w.add("Khối Word "+n.localName+" cần đối chiếu.")}
 if(legacyBlank)w.add("Đã bỏ "+legacyBlank+" đối tượng MathType rỗng (cả dữ liệu công thức và ảnh hiển thị đều trống).");if(legacyLatex)w.add("Đã đọc trực tiếp "+legacyLatex+" lượt công thức MathType thành LaTeX.");if(legacyConverted)w.add("Đã chuyển "+legacyConverted+" lượt ảnh WMF sang PNG; cần đối chiếu ký hiệu/font với Word gốc.");return {lines,tokens,images,original,warnings:[...w],mathCount,legacyLatex,legacyConverted,legacyFailed,legacyBlank,legacyNames,formulaIssues}}

function explicitDS(solution){
 const slots=Array.from({length:4},()=>new Set());
 const re=/(?:^|[.;:\n]\s*|\bÝ\s+)(?:[Ýý]\s+)?([a-d](?:\s*,\s*[a-d])*)\s*\)?\s*(đúng|sai)(?=\s|[.:;,]|$)/giu;
 for(const m of String(solution||"").matchAll(re))for(const label of m[1].toLowerCase().match(/[a-d]/g))slots["abcd".indexOf(label)].add(m[2].toLowerCase()==="đúng");
 return slots.map(s=>s.size===1?[...s][0]:null);
}
function applyDSKey(rows,text){
 const changes=[],used=new Set();
 for(const line of String(text).split(/\r?\n/).map(x=>x.trim()).filter(Boolean)){
  const m=/^(?:Câu\s*)?(\d+)\s*[:.)-]?\s*([ĐDSđdsTFtf](?:[\s,;–-]*[ĐDSđdsTFtf]){3})$/u.exec(line);
  if(!m)throw Error("Sai định dạng dòng: "+line+". Ví dụ: 29 Đ Đ Đ S");
  const n=String(Number(m[1])),matches=rows.filter(q=>q.kind==="DS"&&String(Number(q.number))===n);
  if(matches.length!==1||used.has(n))throw Error("Số câu "+n+" không duy nhất trong phần Đ/S hoặc bị lặp.");
  if(matches[0].options.length!==4)throw Error("Câu "+n+" chưa đủ 4 ý.");
  used.add(n);changes.push([matches[0],m[2].match(/[ĐDSđdsTFtf]/g).map(v=>/^[ĐDT]$/i.test(v))]);
 }
 if(!changes.length)throw Error("Chưa nhập bảng đáp án.");
 return changes;
}

function parse(lines,tokens=[],assumeDS=false){let rows=[],warnings=[],head=[],part="",q=null,mode="stem",last=null,tail=false;const types={I:"TN",II:"DS",III:"TLN",IV:"TL","1":"TN","2":"DS","3":"TLN","4":"TL"},conv=t=>decodeQuestion(t,tokens).trim(),append=(o,k,t)=>{if(t.trim())o[k]+=(o[k]?"\n":"")+conv(t)};
 function finish(){if(!q)return;if(!q.kind)q.kind=q.options.length?(q.options.every(o=>/[a-d]/.test(o.label))?"DS":"TN"):"TL";
 if(q.kind==="TN"){const a=q.options.map((o,i)=>o.mark?i:-1).filter(i=>i>=0);q.answer=/^[A-D]$/i.test(q.key)?q.key.toUpperCase():a.length===1?"ABCD"[a[0]]:"";if(q.key&&a.length===1&&q.answer!=="ABCD"[a[0]]){q.answer="";warnings.push("Câu "+q.number+": gạch chân và đáp án mâu thuẫn.")}}
 if(q.kind==="DS"){q.ds=q.options.map(o=>o.truth??(assumeDS?!!o.mark:null));const k=q.key.split(/[\s,;–-]+/).filter(Boolean);if(k.length===4&&k.every(x=>/^(Đ|D|S|Đúng|Sai|T|F)$/i.test(x)))q.ds=k.map(x=>/^(Đ|D|Đúng|T)$/i.test(x))}
 if(q.kind==="DS"){const found=explicitDS(q.solution);q.ds=q.ds.map((v,i)=>{if(found[i]===null||found[i]===undefined)return v;if(v!==null&&v!==found[i]){warnings.push("Câu "+q.number+": đáp án và lời giải Đ/S mâu thuẫn ở ý "+"abcd"[i]);return null}return found[i]});}
 if(q.kind==="TLN")q.answer=q.key;rows.push(q);q=null}
 for(const line of lines){let t=line.text.trim();if(!t)continue;const p=/^PHẦN\s+(IV|III|II|I|[1-4])(?:\s|[.:–-]|$)/i.exec(t);if(p){finish();part=types[p[1].toUpperCase()];head.push(t);tail=false;continue}
 if(/^(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP ÁN TOÀN (?:ĐỀ|BÀI)|HƯỚNG DẪN CHẤM)\s*[:.]?$/i.test(t)){finish();tail=true;warnings.push("Bảng đáp án riêng: cần nhập/đối chiếu thủ công.");head.push(t);continue}if(tail){head.push(t);continue}
 const c=/^(?:Câu|Bài)\s*(\d+)\s*[.:)\-–]\s*/i.exec(t);let off=line.text.indexOf(t);if(c){finish();q={number:c[1],kind:part,stem:"",options:[],answer:"",ds:[],solution:"",key:""};mode="stem";last=null;off+=c[0].length;t=t.slice(c[0].length)}
 if(!q){head.push(t);continue}
 const sm=/^(?:Lời\s+giải|Giải\s+chi\s+tiết|Hướng\s+dẫn\s+giải)\s*[:.]?\s*/i.exec(t);if(sm){mode="solution";append(q,"solution",t.slice(sm[0].length));continue}const am=/^(?:Đáp án|Đáp số|Kết quả)\s*[:.]\s*/i.exec(t);if(am){q.key=t.slice(am[0].length).trim();continue}
 if(mode==="solution"){append(q,"solution",t);continue}
 const re=q.kind==="TLN"||q.kind==="TL"?null:q.kind==="TN"?/(^|\s)([A-D])[.)]\s*/g:q.kind==="DS"?/(^|\s)([a-d])[.)]\s*/g:/(^|\s)([A-Da-d])[.)]\s*/g;
 let ms=re?[...t.matchAll(re)]:[];
 // In the question stem, an inline B. / B) referring to point B is not an option.
 // Only discard pre-A markers that occur inline, never a marker at the start of a paragraph.
 if((q.kind==="TN"||!q.kind&&ms.every(m=>/^[A-D]$/.test(m[2])))&&!q.options.length&&ms.length){const firstA=ms.findIndex(m=>m[2]==="A");if(firstA>0&&ms.slice(0,firstA).every(m=>m.index>0))ms=ms.slice(firstA);else if(firstA<0&&ms.every(m=>m.index>0))ms=[]}
 if(ms.length){const before=t.slice(0,ms[0].index);if(before.trim()){if(last)append(last,"text",before);else append(q,"stem",before)}for(let j=0;j<ms.length;j++){const z=ms[j],end=ms[j+1]?.index??t.length,seg=t.slice(z.index+z[0].length,end).trim(),mark=(line.marks||[]).some(([a,b])=>a<off+end&&b>off+z.index+z[1].length),truth=/\s*(?:\[(Đúng|Sai)\]|\((Đúng|Sai)\))\s*$/i.exec(seg);last={label:z[2],text:conv(truth?seg.slice(0,truth.index):seg),mark,truth:truth?(truth[1]||truth[2]).toLowerCase()==="đúng":null};q.options.push(last)}}
 else if(last){append(last,"text",t);if(line.marks?.length)last.mark=true}else append(q,"stem",t)}
 finish();if(head.some(t=>!/^PHẦN\s/i.test(t)))warnings.push("Có nội dung ngoài câu hỏi. Đối chiếu mục nguồn, bổ sung dữ kiện chung nếu cần.");return {rows,warnings,head}}
function validate(q){if(!q.stem.trim())return "Thiếu đề bài";if(q.kind==="TN"||q.kind==="DS"){if(q.options.length!==4||q.options.some((o,i)=>!o.text.trim()||o.label.toUpperCase()!=="ABCD"[i]))return "Cần 4 phương án/ý theo thứ tự";if(q.kind==="TN"&&!/^[A-D]$/.test(q.answer))return "Chưa xác nhận đáp án";if(q.kind==="DS"&&(q.ds.length!==4||q.ds.some(v=>typeof v!=="boolean")))return "Chưa xác nhận đủ 4 ý"}if(q.kind==="TLN"&&(!q.answer.trim()||q.answer.trim().length>4||!/^[+-]?\d+(?:[,.]\d+)?$/.test(q.answer.trim())))return "Đáp án ngắn: số, tối đa 4 ký tự, không đơn vị";return ""}
function serialize(rows){const ks=["TN","DS","TLN","TL"],ts=["PHẦN I. Trắc nghiệm","PHẦN II. Đúng/Sai","PHẦN III. Trả lời ngắn","PHẦN IV. Tự luận"];return ks.map((k,i)=>{const a=rows.filter(q=>q.kind===k);return a.length?"% "+ts[i]+"\n"+a.map(q=>{let ans="";if(k==="TN"||k==="DS")ans=(k==="TN"?"\\choice":"\\choiceTF")+"\n"+q.options.map((o,j)=>"{"+((k==="TN"?q.answer==="ABCD"[j]:q.ds[j])?"\\True ":"")+o.text+"}").join("\n");if(k==="TLN")ans="\\shortans{"+q.answer.trim().replace(".",",")+"}";return "\\begin{ex}\n"+q.stem+"\n"+ans+"\n\\loigiai{"+q.solution+"}\n\\end{ex}"}).join("\n\n"):""}).filter(Boolean).join("\n\n")+"\n"}
function zipStore(entries){const enc=new TextEncoder();let chunks=[],central=[],offset=0,table=Array.from({length:256},(_,i)=>{for(let k=0;k<8;k++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});function crc(b){let x=0xffffffff;for(const v of b)x=table[(x^v)&255]^(x>>>8);return (x^0xffffffff)>>>0}function buf(n){let a=new Uint8Array(n);return [a,new DataView(a.buffer)]}for(const [name,value] of entries){let n=enc.encode(name),b=typeof value==="string"?enc.encode(value):value,c=crc(b),[h,d]=buf(30);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,2048,true);d.setUint32(14,c,true);d.setUint32(18,b.length,true);d.setUint32(22,b.length,true);d.setUint16(26,n.length,true);chunks.push(h,n,b);let [z,v]=buf(46);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,2048,true);v.setUint32(16,c,true);v.setUint32(20,b.length,true);v.setUint32(24,b.length,true);v.setUint16(28,n.length,true);v.setUint32(42,offset,true);central.push(z,n);offset+=h.length+n.length+b.length}let size=central.reduce((n,x)=>n+x.length,0),[e,d]=buf(22);d.setUint32(0,0x06054b50,true);d.setUint16(8,entries.length,true);d.setUint16(10,entries.length,true);d.setUint32(12,size,true);d.setUint32(16,offset,true);return new Blob([...chunks,...central,e],{type:"application/zip"})}

return {archive,unzip,readWord,parse,validate,serialize,zipStore,decode,explicitDS,applyDSKey}
})();