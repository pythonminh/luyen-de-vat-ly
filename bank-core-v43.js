const BankCore=(function makeCore(){
  "use strict";
  function clean(s){return s.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))).replace(/\r\n/g,"\n")}
  function skip(s,i){while(/\s/.test(s[i]||"")&&i<s.length)i++;return i}
  function group(s,i,open="{",close="}"){i=skip(s,i);if(s[i]!==open)return null;let d=1;for(let j=i+1;j<s.length;j++){if(s[j]==="\\"){if(s[j+1]===open||s[j+1]===close||s[j+1]==="\\"){j++;continue}}if(s[j]===open)d++;if(s[j]===close&&!--d)return {value:s.slice(i+1,j),end:j+1,start:i}}return null}
  function command(s,name,from=0){let re=new RegExp("\\\\"+name+"(?![A-Za-z])","g");re.lastIndex=from;let m=re.exec(s);if(!m)return null;let end=skip(s,re.lastIndex),opt=group(s,end,"[","]");if(opt)end=skip(s,opt.end);return {start:m.index,end,name}}
  function take(s,c,n){let out=[],end=c.end;for(let i=0;i<n;i++){let a=group(s,end);if(!a)break;out.push(a.value);end=a.end}return {args:out,end}}
  function parse(raw){
    let rows=[],lastEnd=0,dang="Chưa phân dạng";const masked=raw.replace(/(^|[^\\])(?:\\\\)*%[^\r\n]*/g,m=>m.slice(0,m.indexOf("%"))+" ".repeat(m.length-m.indexOf("%")));const re=/\\begin\s*\{(ex|bt)\}([\s\S]*?)\\end\s*\{\1\}/g;let m;
    while((m=re.exec(masked))){
      const prefix=raw.slice(lastEnd,m.index),before=clean(prefix);const original=raw.slice(m.index,re.lastIndex);const rawBody=original.replace(/^\\begin\s*\{(?:ex|bt)\}/,"").replace(/\\end\s*\{(?:ex|bt)\}$/,"");lastEnd=re.lastIndex;
      let c,off=0;while((c=command(before,"dangbt",off))){let a=take(before,c,1);if(a.args.length)dang=a.args[0].trim();off=Math.max(c.end,a.end,c.start+1)}
      let body=clean(rawBody).trim();let id=(rawBody.match(/%\s*ID:\s*([^\r\n]+)/i)||prefix.match(/%\s*ID:\s*([^\r\n]+)[\s\S]*$/i)||[])[1]?.trim()||"";
      let level=(rawBody.match(/%\s*Mức:\s*(NB|TH|VDC|VD)\b/i)||prefix.match(/%\s*Mức:\s*(NB|TH|VDC|VD)\b/i)||[])[1]?.toUpperCase()||"";
      const lead=group(body,0,"[","]");if(lead)body=body.slice(lead.end).trim();
      let sol="",issue=[];const sc=command(body,"loigiai");
      if(sc){let a=take(body,sc,1);if(a.args.length){sol=a.args[0];body=body.slice(0,sc.start)+body.slice(a.end)}else issue.push("Lời giải thiếu dấu ngoặc")}
      const cmds=["choiceTFt","choiceTF","choice","shortans"].map(x=>command(body,x)).filter(Boolean).sort((a,b)=>a.start-b.start);
      let kind="TL",options=[],answer="",valid=false;
      if(cmds.length){let c=cmds[0],n=c.name==="shortans"?1:4,a=take(body,c,n);kind={choice:"TN",choiceTF:"DS",choiceTFt:"DS",shortans:"TLN"}[c.name];
        if(kind==="TLN"){answer=(a.args[0]||"").trim().replace(/^\$|\$$/g,"").trim();valid=!!answer}
        else{options=a.args.map(t=>({correct:/\\True(?![A-Za-z])/.test(t),text:t.replace(/\\True(?![A-Za-z])/g,"").trim()}));valid=options.length===4&&options.every(o=>o.text)&& (kind==="DS"||options.filter(o=>o.correct).length===1)}
        body=body.slice(0,c.start)+body.slice(a.end);if(!valid)issue.push("Thiếu hoặc sai cấu trúc đáp án");if(cmds.length>1){valid=false;issue.push("Nhiều lệnh đáp án trong một câu")}
      }
      if(!body.trim()){valid=false;issue.push("Thiếu đề bài")}
      if(/\\begin\s*\{(?:tikzpicture|axis|pspicture)\}/.test(body+sol))issue.push("TikZ cần biên dịch SVG");
      if(/\\(?:tkzTabInit|tkzTabVar|begin\s*\{tabular|begin\s*\{tabularx)/.test(body+sol))issue.push("Bảng LaTeX cần kiểm tra hiển thị");
      if(!sol.trim())issue.push("Chưa có lời giải nguồn");
      rows.push({id:String(rows.length+1),sourceId:id,kind,level,dang,text:body.trim(),options,answer,solution:sol,gradable:valid,issues:issue,raw:original,sourceStart:m.index,sourceEnd:re.lastIndex,lineStart:raw.slice(0,m.index).split('\n').length,lineEnd:raw.slice(0,re.lastIndex).split('\n').length});
    }
    return rows;
  }
  function number(s){let t=String(s??"").trim().replace(/\{,\}/g,",").replace(",",".");return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)?Number(t):null}
  function score(q,a){if(!q.gradable)return null;if(q.kind==="TN")return Number.isInteger(a)&&!!q.options[a]?.correct?1:0;if(q.kind==="DS"){let n=q.options.filter((o,i)=>a?.[i]===o.correct).length;return [0,.1,.25,.5,1][n]}let x=number(a),y=number(q.answer);return x!==null&&y!==null?Number(Math.abs(x-y)<1e-9):Number(!!String(a??"").trim()&&String(a).trim()===q.answer.trim())}
  function answer(q){return q.kind==="TN"?q.options.map((o,i)=>o.correct?"ABCD"[i]:"").filter(Boolean).join(", "):q.kind==="DS"?q.options.map(o=>o.correct?"Đ":"S").join(" – "):q.answer}
  function variant(q,n){
    if(q.sourceId!=="L12C2B9-57-TLN"&&q.id!=="L12C2B9-57-TLN")return null;
    if(!/^\d{1,5}$/.test(String(n)))return null;n=Number(n);
    const V=4+(n%5),d=.2+(Math.floor(n/5)%5)*.1,N=V*10,p=Number((N*d/V).toFixed(2)),fmt=x=>Number(x.toFixed(2)).toString().replace(".",",");
    return {...q,variant:n,text:`Một quả bóng có thể tích khi căng là $${V}\\,\\ell$. Mỗi lần bơm đưa vào bóng $${fmt(d)}\\,\\ell$ không khí ở áp suất $1\\,\\text{atm}$. Ban đầu bóng không có không khí. Coi nhiệt độ không đổi. Sau $${N}$ lần bơm, áp suất khí trong bóng là bao nhiêu atm?`,answer:fmt(p),solution:`Áp dụng định luật Boyle: $p_0n\\Delta V=pV$. Suy ra $p=\\dfrac{1\\cdot ${N}\\cdot ${fmt(d)}}{${V}}=${fmt(p)}\\,\\text{atm}$.`,gradable:true,issues:[]}
  }
  
const MAX_EXAM_QUESTIONS=500,MAX_EXAM_TOKEN=8000;
function encodeExam(qs){
 if(!Array.isArray(qs)||!qs.length||qs.length>MAX_EXAM_QUESTIONS)throw Error("Mỗi đề hỗ trợ từ 1 đến "+MAX_EXAM_QUESTIONS+" câu.");
 let dict=[],items=[],seen=new Set(),run=null;
 const flush=()=>{if(run){items.push(run.f.toString(36)+"."+run.start.toString(36)+(run.end!==run.start?"-"+run.end.toString(36):""));run=null}};
 for(const q of qs){
  let f=q.fileId||"pilot",id=String(q.id),v=q.variant===undefined?"":String(q.variant);
  if(!/^(?:pilot|[0-9a-f]{16}-[0-9a-f]{8})$/.test(f)||!(/^[1-9]\d{0,5}$/.test(id)||/^L12C2B9-[\w-]+$/.test(id))||v&&!/^\d{1,5}$/.test(v))throw Error("Câu không có ID chia sẻ hợp lệ.");
  let k=f+":"+id+":"+v;if(seen.has(k))throw Error("Đề có câu trùng.");seen.add(k);
  let i=dict.indexOf(f);if(i<0){i=dict.length;dict.push(f)}
  if(/^[1-9]\d{0,5}$/.test(id)&&!v){
   let n=Number(id);if(run&&run.f===i&&n===run.end+1)run.end=n;else{flush();run={f:i,start:n,end:n}};continue;
  }
  flush();let code=/^[1-9]\d{0,5}$/.test(id)?Number(id).toString(36):"!"+id;
  items.push(i.toString(36)+"."+code+(v?"."+Number(v).toString(36):""));
 }
 flush();let token="v2~"+dict.join(",")+"~"+items.join(",");
 if(token.length>MAX_EXAM_TOKEN)throw Error("Link tĩnh quá dài. Hãy dùng ADMIN để tạo link ngắn cho toàn bộ đề.");
 return token;
}
function decodeExam(token){
 if(typeof token!=="string"||!token||token.length>MAX_EXAM_TOKEN)throw Error("Link đề không hợp lệ.");
 let parts=token.split("~"),v2=parts.length===3&&parts[0]==="v2";if(!v2&&parts.length!==2)throw Error("Link đề không hợp lệ.");
 let dict=parts[v2?1:0].split(","),items=parts[v2?2:1].split(",");
 if(!dict.length||dict.length>MAX_EXAM_QUESTIONS||new Set(dict).size!==dict.length||dict.some(f=>!/^(?:pilot|[0-9a-f]{16}-[0-9a-f]{8})$/.test(f))||!items.length||items.length>MAX_EXAM_QUESTIONS)throw Error("Link đề không hợp lệ.");
 let seen=new Set(),out=[];
 const append=(f,id,v)=>{if(out.length>=MAX_EXAM_QUESTIONS)throw Error("Đề vượt quá "+MAX_EXAM_QUESTIONS+" câu.");let k=f+":"+id+":"+(v??"");if(seen.has(k))throw Error("Đề có câu trùng.");seen.add(k);out.push({fileId:f==="pilot"?null:f,id,variant:v})};
 for(const item of items){
  let [idx,id,v,...rest]=item.split(".");if(rest.length||!/^[0-9a-z]{1,2}$/.test(idx)||!dict[parseInt(idx,36)])throw Error("Mã câu không hợp lệ.");
  let f=dict[parseInt(idx,36)];
  if(!v2){if(!(/^[1-9]\d{0,5}$/.test(id||"")||/^L12C2B9-[\w-]+$/.test(id||""))||(v!==undefined&&!/^\d{1,5}$/.test(v)))throw Error("Mã câu không hợp lệ.");append(f,id,v);continue}
  if(v!==undefined&&(!/^[0-9a-z]{1,4}$/.test(v)||parseInt(v,36)>99999))throw Error("Mã biến thể không hợp lệ.");
  let variant=v===undefined?undefined:String(parseInt(v,36));
  if(/^!L12C2B9-[\w-]+$/.test(id||"")){append(f,id.slice(1),variant);continue}
  if(!/^[0-9a-z]{1,4}(?:-[0-9a-z]{1,4})?$/.test(id||""))throw Error("Mã câu không hợp lệ.");
  let [first,last]=id.split("-"),lo=parseInt(first,36),hi=last===undefined?lo:parseInt(last,36);
  if(lo<1||hi>999999||hi<lo||hi-lo+1>MAX_EXAM_QUESTIONS-out.length||last!==undefined&&v!==undefined)throw Error("Khoảng câu không hợp lệ.");
  for(let n=lo;n<=hi;n++)append(f,String(n),variant);
 }
 return out;
}
function complete(q,a){if(q.kind==="TN")return Number.isInteger(a)&&a>=0&&a<q.options.length;if(q.kind==="DS")return q.options.length===4&&q.options.every((_,i)=>typeof a?.[i]==="boolean");return typeof a==="string"&&!!a.trim()}


function examReport(qs,answers,key){
 let rows=qs.map((q,i)=>{let a=answers[key(q)],done=complete(q,a),score=q.gradable?scoreQuestion(q,a):null;
 return {number:i+1,kind:q.kind,id:q.sourceId||q.id,done,score,status:!done?"Chưa hoàn thành":score===null?"Tự luận / tự đối chiếu":score===1?"Đúng":score===0?"Sai":"Đúng một phần",given:q.kind==="TN"?(Number.isInteger(a)?"ABCD"[a]||"":""):q.kind==="DS"?q.options.map((_,j)=>typeof a?.[j]==="boolean"?(a[j]?"Đ":"S"):"–").join(" "):String(a??""),expected:q.gradable?answer(q):""};
 });let auto=rows.filter(r=>r.score!==null),total=auto.reduce((s,r)=>s+r.score,0);
 return {rows,total:rows.length,done:rows.filter(r=>r.done).length,correct:auto.filter(r=>r.score===1&&r.done).length,wrong:auto.filter(r=>r.score===0&&r.done).length,partial:auto.filter(r=>r.score>0&&r.score<1).length,ungraded:rows.length-auto.length,auto:auto.length,points:auto.length?total/auto.length*10:null};
}
function scoreQuestion(q,a){return score(q,a)}
function remaining(deadline,now){return Math.max(0,Math.ceil((deadline-now)/1000))}
function formatTime(s){s=Math.max(0,Math.floor(s));return String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0")}

return {clean,group,command,take,parse,score,answer,variant,encodeExam,decodeExam,complete,examReport,remaining,formatTime};
})();
