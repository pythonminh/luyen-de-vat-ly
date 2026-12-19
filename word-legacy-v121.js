"use strict";
// Render the MathType placeable WMF subset, preserving each positioned glyph.
// Unsupported record/font/encoding => retain the original, never guess.
window.WordLegacy=(()=>{
const symbols={"32": " ", "33": "!", "34": "∀", "35": "#", "36": "∃", "37": "%", "38": "&", "39": "∋", "40": "(", "41": ")", "42": "∗", "43": "+", "44": ",", "45": "−", "46": ".", "47": "/", "48": "0", "49": "1", "50": "2", "51": "3", "52": "4", "53": "5", "54": "6", "55": "7", "56": "8", "57": "9", "58": ":", "59": ";", "60": "<", "61": "=", "62": ">", "63": "?", "64": "≅", "65": "Α", "66": "Β", "67": "Χ", "68": "∆", "69": "Ε", "70": "Φ", "71": "Γ", "72": "Η", "73": "Ι", "74": "ϑ", "75": "Κ", "76": "Λ", "77": "Μ", "78": "Ν", "79": "Ο", "80": "Π", "81": "Θ", "82": "Ρ", "83": "Σ", "84": "Τ", "85": "Υ", "86": "ς", "87": "Ω", "88": "Ξ", "89": "Ψ", "90": "Ζ", "91": "[", "92": "∴", "93": "]", "94": "⊥", "95": "_", "96": "", "97": "α", "98": "β", "99": "χ", "100": "δ", "101": "ε", "102": "φ", "103": "γ", "104": "η", "105": "ι", "106": "ϕ", "107": "κ", "108": "λ", "109": "µ", "110": "ν", "111": "ο", "112": "π", "113": "θ", "114": "ρ", "115": "σ", "116": "τ", "117": "υ", "118": "ϖ", "119": "ω", "120": "ξ", "121": "ψ", "122": "ζ", "123": "{", "124": "|", "125": "}", "126": "∼", "160": "€", "161": "ϒ", "162": "′", "163": "≤", "164": "⁄", "165": "∞", "166": "ƒ", "167": "♣", "168": "♦", "169": "♥", "170": "♠", "171": "↔", "172": "←", "173": "↑", "174": "→", "175": "↓", "176": "°", "177": "±", "178": "″", "179": "≥", "180": "×", "181": "∝", "182": "∂", "183": "•", "184": "÷", "185": "≠", "186": "≡", "187": "≈", "188": "…", "189": "", "190": "─", "191": "↵", "192": "ℵ", "193": "ℑ", "194": "ℜ", "195": "℘", "196": "⊗", "197": "⊕", "198": "∅", "199": "∩", "200": "∪", "201": "⊃", "202": "⊇", "203": "⊄", "204": "⊂", "205": "⊆", "206": "∈", "207": "∉", "208": "∠", "209": "∇", "210": "", "211": "", "212": "", "213": "∏", "214": "√", "215": "⋅", "216": "¬", "217": "∧", "218": "∨", "219": "⇔", "220": "⇐", "221": "⇑", "222": "⇒", "223": "⇓", "224": "◊", "225": "〈", "226": "", "227": "", "228": "", "229": "∑", "230": "⎛", "231": "⎜", "232": "⎝", "233": "⎡", "234": "⎢", "235": "⎣", "236": "⎧", "237": "⎨", "238": "⎩", "239": "⎪", "241": "〉", "242": "∫", "243": "⌠", "244": "", "245": "⌡", "246": "⎞", "247": "⎟", "248": "⎠", "249": "⎤", "250": "⎥", "251": "⎦", "252": "⎫", "253": "⎬", "254": "⎭"};
function render(bytes,widthPt,makeCanvas){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<40||bytes.length>2000000||d.getUint32(0,true)!==0x9ac6cdd7)throw Error("WMF không có khung chuẩn");
 const left=d.getInt16(6,true),top=d.getInt16(8,true),w=d.getInt16(10,true)-left,h=d.getInt16(12,true)-top;
 if(w<=0||h<=0||w/h>80||h/w>80)throw Error("Khung WMF không hợp lệ");
 const width=Math.max(48,Math.min(1800,Math.round((widthPt||w/d.getUint16(14,true)*72)*4))),height=Math.max(20,Math.round(width*h/w));
 if(height>2400)throw Error("Ảnh quá lớn");
 const canvas=makeCanvas(width,height),ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,width,height);ctx.scale(width/w,height/h);ctx.translate(-left,-top);
 const obs=[];let f=null,pen=null,brush=null,x=0,y=0,align=0,color="#000",count=0;
 const col=(a,p)=>"#"+[a[p],a[p+1],a[p+2]].map(v=>v.toString(16).padStart(2,"0")).join("");
 const add=o=>{const i=obs.indexOf(null);if(i<0)obs.push(o);else obs[i]=o};
 const st=(a,p)=>a.getInt16(p,true),ut=(a,p)=>a.getUint16(p,true);
 for(let p=40;p+6<=bytes.length;){
  const size=d.getUint32(p,true)*2,k=d.getUint16(p+4,true);if(size<6||size+p>bytes.length||++count>10000)throw Error("WMF lỗi record");
  const a=bytes.subarray(p+6,p+size),v=new DataView(a.buffer,a.byteOffset,a.byteLength);p+=size;
  if(k===0)break;
  switch(k){
   case 0x102:case 0x201:case 0x209: if(k===0x209)color=col(a,0);break;
   case 0x20b: if(st(v,0)!==top||st(v,2)!==left)throw Error("WMF có hệ tọa độ khác");break;
   case 0x20c: if(st(v,0)!==h||st(v,2)!==w)throw Error("WMF có tỷ lệ khác");break;
   case 0x626: // MathType embedded data; never execute.
    break;
   case 0x12e:align=ut(v,0);break;
   case 0x214:y=st(v,0);x=st(v,2);break;
   case 0x213:{const yy=st(v,0),xx=st(v,2);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.strokeStyle=pen?.color||"#000";ctx.lineWidth=Math.max(1,pen?.width||1);ctx.stroke();x=xx;y=yy;break}
   case 0x2fb:{const name=new TextDecoder("windows-1252").decode(a.subarray(18)).split("\0")[0];add({kind:"font",name,height:Math.abs(st(v,0)),width:Math.abs(st(v,2)),italic:!!a[10],bold:st(v,8)>=700,charset:a[13]});break}
   case 0x2fa:add({kind:"pen",width:Math.abs(st(v,2)),color:col(a,6)});break;
   case 0x2fc:add({kind:"brush",color:col(a,2),style:ut(v,0)});break;
   case 0x12d:{const o=obs[ut(v,0)];if(o?.kind==="font")f=o;if(o?.kind==="pen")pen=o;if(o?.kind==="brush")brush=o;break}
   case 0x1f0:obs[ut(v,0)]=null;break;
   case 0x324:{const n=ut(v,0);if(n<2||n>2000||2+n*4>a.length)throw Error("WMF đa giác lỗi");ctx.beginPath();ctx.moveTo(st(v,2),st(v,4));for(let i=1;i<n;i++)ctx.lineTo(st(v,2+i*4),st(v,4+i*4));ctx.closePath();if(brush&&brush.style===0){ctx.fillStyle=brush.color;ctx.fill()}ctx.strokeStyle=pen?.color||"#000";ctx.lineWidth=Math.max(1,pen?.width||1);ctx.stroke();break}
   case 0xa32:{
    if(!f||!f.height||f.height>10000)throw Error("Thiếu font");const n=ut(v,4),opts=ut(v,6);if(!n||n>2000||opts!==0||8+n>a.length)throw Error("WMF text không hỗ trợ");
    let xx=align&1?x:st(v,2),yy=align&1?y:st(v,0),off=8+((n+1)&~1);
    const hasDx=off+2*n<=a.length;if(!hasDx&&(align&1))throw Error("Thiếu khoảng cách ký tự");
    let family="Times New Roman, serif";ctx.fillStyle=color;ctx.textBaseline=(align&24)===24?"alphabetic":(align&8)?"bottom":"top";ctx.textAlign="left";
    for(let i=0;i<n;i++){
     const code=a[8+i];let ch;
     if(/^Symbol$/i.test(f.name)){ch=symbols[code];if(!ch||/[\uE000-\uF8FF]/.test(ch))throw Error("Symbol chưa hỗ trợ")}
     else if(/^(MT Extra|Euclid Extra|Symbol Tiger)$/i.test(f.name)){if(code!==108)throw Error("Ký hiệu MathType đặc biệt chưa đọc được");ch="ℓ"}
     else if(/^Times New Roman$/i.test(f.name)){ch=new TextDecoder(f.charset===161?"windows-1253":"windows-1252").decode(Uint8Array.of(code));if(ch==="�")throw Error("Ký tự không đọc được")}
     else throw Error("Font WMF chưa hỗ trợ: "+f.name);
     ctx.font=(f.italic?"italic ":"")+(f.bold?"bold ":"")+f.height+"px "+family;
     // Original glyph advance, including offsets between separate numerator/denominator glyphs.
     ctx.fillText(ch,xx,yy);xx+=hasDx?st(v,off+i*2):ctx.measureText(ch).width
    }if(align&1)x=xx;break
   }
   default:throw Error("WMF record chưa hỗ trợ: "+k.toString(16))
  }
 }
 const pixels=ctx.getImageData(0,0,width,height).data;let ink=false;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<230||pixels[i+1]<230||pixels[i+2]<230){ink=true;break}if(!ink)throw Error("WMF trống");return canvas
}
async function png(bytes,widthPt){const canvas=render(bytes,widthPt,(w,h)=>{const c=document.createElement("canvas");c.width=w;c.height=h;return c});const blob=await new Promise(r=>canvas.toBlob(r,"image/png"));if(!blob)throw Error("Không xuất được PNG");return new Uint8Array(await blob.arrayBuffer())}
return {png,render};
})();
