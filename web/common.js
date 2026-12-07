"use strict";
const $=id=>document.getElementById(id);
function node(tag,text,parent){let x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(parent)parent.append(x);return x}
function render(target,text){target.replaceChildren();let parts=String(text||"").split(/(\[\[FIG:[a-f0-9]{24}\]\])/g);for(let p of parts){let m=p.match(/^\[\[FIG:([a-f0-9]{24})\]\]$/);if(m){let im=node("img",undefined,target);im.src="/fig/"+m[1]+".svg";im.alt="Hình TikZ"}else target.append(document.createTextNode(p))}if(window.MathJax?.typesetPromise)window.MathJax.typesetPromise([target]).catch(()=>{})}
async function api(path,body,key){let opt={headers:{}};if(key)opt.headers["X-Admin-Key"]=key;if(body!==undefined){opt.method="POST";opt.headers["Content-Type"]="application/json";opt.body=JSON.stringify(body)}let r=await fetch(path,opt);let x=await r.json().catch(()=>({}));if(!r.ok)throw Error(x.error||"HTTP "+r.status);return x}
