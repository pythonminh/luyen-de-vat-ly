"use strict";
// Decode MathType 5 equation records from the AppsMFCC comment in a WMF.
// Format reference: https://rtf2latex2e.sourceforge.net/MTEF5.html
// Unknown records/templates/characters are rejected (original preview retained).
window.WordMTEF=(()=>{
 const fail=s=>{throw Error("MTEF: "+s)};
 function extract(b){
  const d=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(b.length<40||d.getUint32(0,true)!==0x9ac6cdd7)return null;
  for(let p=40;p+6<=b.length;){const n=d.getUint32(p,true)*2,k=d.getUint16(p+4,true);if(n<6||p+n>b.length)return null;
   if(k===0x626&&n>=49&&d.getUint16(p+6,true)===15&&String.fromCharCode(...b.subarray(p+10,p+18))==="AppsMFCC"){
    const end=p+10+d.getUint16(p+8,true),len=d.getUint32(p+20,true);let s=p+28;
    while(s<end&&b[s]!==0)s++;s++;if(len<12||len>200000||s+len>end||end>p+n)fail("độ dài dữ liệu");
    return b.slice(s,s+len)
   }p+=n
  }return null
 }
 function parse(b){let p=0,count=0;
  const u=()=>{if(p>=b.length)fail("thiếu byte");return b[p++]},u16=()=>u()|(u()<<8),uint=()=>{let n=u();return n===255?u16():n},signed=()=>{let n=u();return n===255?u16()-32768:n-128},str=()=>{let a=[];for(let i=0;i<512;i++){let n=u();if(!n)return String.fromCharCode(...a);a.push(n)}fail("chuỗi quá dài")};
  const skip=n=>{if(n<0||p+n>b.length)fail("vượt giới hạn");p+=n};
  if(u()!==5)fail("phiên bản");skip(4);if(!/^DSMT\d/.test(str()))fail("ứng dụng");u();
  const dims=()=>{let n=u(),half=0,v=0;const nib=()=>{if(!half){v=u();half=1;return v>>4}half=0;return v&15};for(let j=0;j<n;j++){if(nib()>4)fail("đơn vị kích thước");let k=0;while(nib()!==15){if(++k>50)fail("kích thước")}}};
  const list=depth=>{if(depth>40)fail("lồng quá sâu");let a=[];for(;;){if(++count>20000)fail("quá nhiều record");const k=u();if(!k)return a;
   if(k===17){uint();str();continue}if(k===19){str();continue}if(k===8){uint();u();continue}
   if(k===18){u();dims();dims();let n=u();while(n--){if(uint())u()}continue}
   if(k===9){const k=u();skip(k===101?2:k===100?3:1);continue}if(k>=10&&k<=14)continue;if(k===15){uint();continue}
   if(k===16){const o=u();skip(o&1?8:6);if(o&4)str();continue}
   if(k===7){skip(u()*3);continue}
   if(k>=100)fail("record mở rộng "+k);
   if(k<1||k>6)fail("record "+k);
   const o=u();if(o&8){let x=u(),y=u();if(x===128&&y===128)skip(4)}
   if(k===1){if(o&4)skip(2);if(o&2){if(u()!==7)fail("ruler");skip(u()*3)}a.push({k,c:o&1?[]:list(depth+1)});continue}
   if(k===2){let f=signed(),ch=o&32?null:u16();if(o&4)u();if(o&16)u16();if(ch===null)fail("ký tự thiếu MTCode");a.push({k,f,ch,e:o&1?list(depth+1):[]});continue}
   if(k===3){let s=u(),v=u();if(v&128)v=(v&127)|(u()<<8);let opt=u();a.push({k,s,v,opt,c:list(depth+1)});continue}
   if(k===4){skip(2);if(o&2){if(u()!==7)fail("ruler");skip(u()*3)}a.push({k,c:list(depth+1)});continue}
   if(k===5){skip(3);let r=u(),c=u();if(!r||!c||r*c>160)fail("matrix");const borders=b.slice(p,p+Math.ceil((r+1)/4)+Math.ceil((c+1)/4));skip(borders.length);if(borders.some(x=>x))fail("matrix có viền");a.push({k,r,n:c,c:list(depth+1)});continue}
   if(k===6){a.push({k,e:u()});continue}
  }};
  const ast=list(0);if(p!==b.length&&b.subarray(p).some(x=>x!==0))fail("dữ liệu thừa");return ast
 }
 const map={"\uEF02":"\\,","'":"'","−":"-","±":"\\pm ","×":"\\times ","÷":"\\div ","·":"\\cdot ","⋅":"\\cdot ","≤":"\\le ","≥":"\\ge ","≠":"\\ne ","≈":"\\approx ","≡":"\\equiv ","∞":"\\infty ","∈":"\\in ","∉":"\\notin ","∅":"\\emptyset ","∝":"\\propto ","∠":"\\angle ","⊥":"\\perp ","∥":"\\parallel ","→":"\\to ","←":"\\leftarrow ","⇒":"\\Rightarrow ","⇔":"\\Leftrightarrow ","↔":"\\leftrightarrow ","°":"^{\\circ}","′":"^{\\prime}","″":"^{\\prime\\prime}","Ω":"\\Omega ","ℓ":"\\ell ","µ":"\\mu ","∆":"\\Delta ","…":"\\ldots ","∑":"\\sum ","∫":"\\int ","√":"\\sqrt{}","∂":"\\partial ","∇":"\\nabla ","ϕ":"\\varphi ","ϑ":"\\vartheta ","ϵ":"\\varepsilon ","ϖ":"\\varpi ","{":"\\{","}":"\\}","%":"\\%","_":"\\_","#":"\\#","&":"\\&","$":"\\$"," ":"\\ "," ":"\\ ","′":"^{\\prime}"};
 const greek=["alpha","beta","gamma","delta","epsilon","zeta","eta","theta","iota","kappa","lambda","mu","nu","xi","omicron","pi","rho",null,"sigma","tau","upsilon","phi","chi","psi","omega"];
 for(let i=0;i<greek.length;i++){let n=greek[i];if(n)map[String.fromCharCode(945+i)]=n==="omicron"?"o":"\\"+n+" "}
 for(const [c,n] of Object.entries({Γ:"Gamma",Δ:"Delta",Θ:"Theta",Λ:"Lambda",Ξ:"Xi",Π:"Pi",Σ:"Sigma",Υ:"Upsilon",Φ:"Phi",Ψ:"Psi",Ω:"Omega",ς:"varsigma"}))map[c]="\\"+n+" ";
 function char(n){let c=String.fromCharCode(n.ch),s=map[c];if(s===undefined){if(/^[\p{L}\p{N}.,:;!?+*/=<>()[\]|-]$/u.test(c)&&!/[\uE000-\uF8FF]/.test(c))s=c;else fail("MTCode "+n.ch.toString(16))}
  if(n.f===1&&/^[A-Za-z]$/.test(c))s="\\mathrm{"+c+"}";if(n.f===7&&/^[A-Za-z]$/.test(c))s="\\mathbf{"+c+"}";
  for(const e of n.e){const a={2:"dot",3:"ddot",8:"tilde",9:"hat",11:"vec",12:"overleftarrow",13:"overleftrightarrow",17:"overline",29:"underline"}[e.e];if(a)s="\\"+a+"{"+s+"}";else if([5,6,18].includes(e.e))s+="'".repeat(e.e===5?1:e.e===6?2:3);else fail("dấu trên ký tự "+e.e)}return s
 }
 function formula(ast){const seq=a=>{let out="";for(let i=0;i<a.length;i++){const n=a[i];if(n.k===2&&n.f===2&&!n.e.length&&/[A-Za-z]/.test(String.fromCharCode(n.ch))){let j=i,t="";while(j<a.length&&a[j].k===2&&a[j].f===2&&!a[j].e.length&&/[A-Za-z]/.test(String.fromCharCode(a[j].ch)))t+=String.fromCharCode(a[j++].ch);out+=/^(sin|cos|tan|cot|ln|log|exp|min|max|lim)$/.test(t)?"\\"+t+" ":t;i=j-1}else out+=node(n)}return out},lines=n=>n.c.filter(x=>x.k===1),slots=(n,num)=>{let l=lines(n);if(l.length!==num)fail("số slot "+n.s+":"+l.length);return l.map(x=>seq(x.c))};
  function node(n){if(n.k===1)return seq(n.c);if(n.k===2)return char(n);if(n.k===4){if(n.c.some(x=>x.k!==1))fail("pile");return "\\begin{gathered}"+n.c.map(node).join("\\\\")+"\\end{gathered}"}
   if(n.k===5){let l=lines(n);if(l.length!==n.r*n.n)fail("matrix");let a=[];for(let i=0;i<n.r;i++)a.push(l.slice(i*n.n,(i+1)*n.n).map(node).join("&"));return "\\begin{matrix}"+a.join("\\\\")+"\\end{matrix}"}
   if(n.k!==3)fail("record kết quả");const s=n.s,v=n.v;
   if(s<=8){if(v>3)fail("fence variation");let main=n.c.filter(x=>x.k===1||x.k===4);if(main.length!==1)fail("fence slots");let x=node(main[0]),pair=[["\\langle","\\rangle"],["(",")"],["\\{","\\}"],["[","]"],["|","|"],["\\Vert","\\Vert"],["\\lfloor","\\rfloor"],["\\lceil","\\rceil"]][s];if(!pair)fail("fence");return "\\left"+(v&1?pair[0]:".")+" "+x+"\\right"+(v&2?pair[1]:".")+" "}
   if(s===14&&v===36){let [a,b]=slots(n,2);if(b||n.c.filter(x=>x.k===2).some(x=>x.ch!==8594))fail("arrow variation");return "\\xrightarrow{"+a+"}"}
   if(s===37&&v===30){let [a]=slots(n,1);return "\\boxed{"+a+"}"}
   if(s===10){let a=slots(n,2);if(v>1)fail("root variation");return "\\sqrt"+(v===1?"["+a[1]+"]":"")+"{"+a[0]+"}"}
   if(s===11){if(v>7)fail("fraction variation");let [a,b]=slots(n,2);return "\\frac{"+a+"}{"+b+"}"}
   if([27,28,29].includes(s)){if(v!==0)fail("script trước ký tự");const [a,b]=slots(n,2);if(s===27&&b||s===28&&a)fail("script slot");return (s!==28?"_{"+a+"}":"")+(s!==27?"^{"+b+"}":"")}
   if([12,13,31,32,33].includes(s)){let [a]=slots(n,1);if(v!==0&&!(s===31&&v===2))fail("accent variation");return "\\"+({12:"underline",13:"overline",31:"vec",32:"tilde",33:"hat"}[s])+"{"+a+"}"}
   fail("template "+s+":"+v)
  }
  let out=seq(ast);if(!out.trim())fail("công thức trống");return out.replace(/(?:\\mathrm\{([A-Za-z])\})+/g,m=>"\\mathrm{"+m.replace(/\\mathrm\{([A-Za-z])\}/g,"$1")+"}").replace(/(\d),(?=\d)/g,"$1{,}").replace(/(\d)(?:\\ |\\,| +)+(kHz|MHz|GHz|Hz|km\/h|m\/s|cm\/s|mm\/s|mm|cm|dm|km|ms|kg|mg|kPa|Pa|kJ|MJ|kW|mV|mA|Wb|N|J|W|V|A|T|K|m|s|g|L)(?![A-Za-z0-9])/g,"$1\\,\\mathrm{$2}")
 }
 return {extract,parse,formula,latex(b){const e=extract(b);return e?formula(parse(e)):null}}
})();
