const ORIGIN="https://pythonminh.github.io";
const PREFIX="/luyen-de-vat-ly/";
const WINDOW=600000;
function reply(data,status=200){return Response.json(data,{status,headers:{"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}})}
async function digest(s){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(n=>n.toString(16).padStart(2,"0")).join("")}
async function eq(a,b){let x=await digest(a),y=await digest(b),v=0;for(let i=0;i<x.length;i++)v|=x.charCodeAt(i)^y.charCodeAt(i);return v===0}
async function admin(req,env){const a=req.headers.get("Authorization")||"";return a.startsWith("Bearer ")&&a.length<=520&&await eq(a.slice(7),env.ADMIN_SECRET)}
function pin(){const n=new Uint32Array(1);do{crypto.getRandomValues(n)}while(n[0]>=4294000000);return String(n[0]%1000000).padStart(6,"0")}
function validId(id){return typeof id==="string"&&/^[0-9a-f-]{36}$/.test(id)}
function scope(u){const p=new URLSearchParams(u.hash.slice(1));p.delete("ac");return p.toString()}
function checkedLink(value){const u=new URL(value);if(u.origin!==ORIGIN||!["b-v59-codes.html","b-v59.html"].includes(u.pathname.slice(PREFIX.length))||!u.pathname.startsWith(PREFIX)||u.search||u.hash.length>12000)throw Error("Link đề không hợp lệ.");const p=new URLSearchParams(u.hash.slice(1));if(!p.has("d")||p.has("ac"))throw Error("Link đề không hợp lệ.");return u}
async function get(db,id){return db.prepare("SELECT * FROM exam_codes WHERE id = ?").bind(id).first()}
async function count(db,k,now){const r=await db.prepare("SELECT failures, expires_at FROM exam_code_attempts WHERE key = ?").bind(k).first();return r&&r.expires_at>now?r.failures:0}
async function failure(db,k,now){await db.prepare("INSERT INTO exam_code_attempts(key,failures,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN expires_at > ? THEN failures+1 ELSE 1 END,expires_at=CASE WHEN expires_at > ? THEN expires_at ELSE excluded.expires_at END").bind(k,now+WINDOW,now,now).run()}
function publicRecord(r){return {id:r.id,title:r.title,link:r.link,code:r.code,enabled:!!r.enabled,created_at:r.created_at,updated_at:r.updated_at}}
export default {async fetch(req,env){
 const u=new URL(req.url);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Cache-Control":"no-store"}});
 if(u.pathname==="/health"&&req.method==="GET"){let ready=!!env.DB&&typeof env.ADMIN_SECRET==="string"&&env.ADMIN_SECRET.length>=24;if(ready)try{await env.DB.prepare("SELECT 1 FROM exam_codes LIMIT 1").first()}catch{ready=false}return reply({service:"LHM Exam Codes",version:1,ready})}
 if(!env.DB||typeof env.ADMIN_SECRET!=="string"||env.ADMIN_SECRET.length<24)return reply({error:"Worker chưa được cấu hình."},503);
 if(req.method!=="POST")return reply({error:"Không hỗ trợ thao tác này."},405);
 if(req.headers.get("Origin")&&req.headers.get("Origin")!==ORIGIN)return reply({error:"Nguồn yêu cầu không hợp lệ."},403);
 if(Number(req.headers.get("Content-Length")||0)>16000)return reply({error:"Yêu cầu quá lớn."},413);
 try{
  const db=env.DB;const path=u.pathname;const isAdmin=path.startsWith("/api/admin/");
  if(isAdmin&&!await admin(req,env))return reply({error:"Không có quyền Admin."},401);
  const raw=await req.text();if(raw.length>16000)return reply({error:"Yêu cầu quá lớn."},413);
  let b;try{b=JSON.parse(raw||"{}")}catch{return reply({error:"Dữ liệu không hợp lệ."},400)}
  if(!b||typeof b!=="object"||Array.isArray(b))return reply({error:"Dữ liệu không hợp lệ."},400);
  const now=Date.now();
  if(path==="/api/admin/create"){
   if(typeof b.title!=="string"||!b.title.trim()||b.title.length>100||typeof b.link!=="string")return reply({error:"Tên hoặc link đề không hợp lệ."},400);
   let link;try{link=checkedLink(b.link)}catch(e){return reply({error:e.message},400)}
   const id=crypto.randomUUID(),code=pin(),s=await digest(scope(link));const p=new URLSearchParams(link.hash.slice(1));p.set("ac",id);link.hash=p.toString();
   await db.prepare("INSERT INTO exam_codes(id,title,link,scope,code,enabled,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)").bind(id,b.title.trim(),link.href,s,code,now,now).run();
   return reply({exam:publicRecord(await get(db,id))});
  }
  if(path==="/api/admin/list"){
   let offset=Math.max(0,Number.isSafeInteger(b.offset)?b.offset:0);
   let r=await db.prepare("SELECT id,title,link,code,enabled,created_at,updated_at FROM exam_codes ORDER BY created_at DESC LIMIT 201 OFFSET ?").bind(offset).all();
   return reply({exams:r.results.slice(0,200).map(publicRecord),more:r.results.length>200});
  }
  if(path==="/api/admin/update"){
   if(!validId(b.id))return reply({error:"ID đề không hợp lệ."},400);
   let r=await get(db,b.id);if(!r)return reply({error:"Không tìm thấy đề."},404);
   const code=b.rotate===true?pin():b.code===undefined?r.code:b.code;
   if(typeof code!=="string"||!/^\d{6}$/.test(code)||b.enabled!==undefined&&typeof b.enabled!=="boolean")return reply({error:"Mã phải có 6 chữ số."},400);
   const enabled=b.enabled===undefined?r.enabled:Number(b.enabled);
   await db.prepare("UPDATE exam_codes SET code=?,enabled=?,updated_at=? WHERE id=?").bind(code,enabled,now,b.id).run();
   return reply({exam:publicRecord(await get(db,b.id))});
  }
  if(path==="/api/review/verify"){
   if(!validId(b.id)||typeof b.code!=="string"||!/^\d{6}$/.test(b.code)||typeof b.scope!=="string"||!/^[0-9a-f]{64}$/.test(b.scope)||typeof b.device!=="string"||!/^[0-9a-f-]{36}$/.test(b.device))return reply({error:"Mã hoặc thông tin đề không hợp lệ."},400);
   const ip=req.headers.get("CF-Connecting-IP")||"unknown";
   const ipKey=await digest(env.ADMIN_SECRET+"|ip|"+b.id+"|"+ip),devKey=await digest(env.ADMIN_SECRET+"|dev|"+b.id+"|"+b.device);
   if(await count(db,ipKey,now)>=60||await count(db,devKey,now)>=6)return reply({error:"Đã thử sai nhiều lần. Hãy chờ 10 phút."},429);
   const r=await get(db,b.id);
   if(!r||!r.enabled||!await eq(b.scope,r.scope))return reply({error:"Mã xem đáp án chưa được mở cho đề này."},403);
   if(!await eq(b.code,r.code)){await failure(db,ipKey,now);await failure(db,devKey,now);return reply({error:"Mã xem đáp án không đúng."},403)}
   await db.prepare("DELETE FROM exam_code_attempts WHERE key=?").bind(devKey).run();
   return reply({ok:true});
  }
  return reply({error:"Không tìm thấy đường dẫn."},404);
 }catch(e){return reply({error:"Không thể xử lý yêu cầu. Kiểm tra Worker và D1."},500)}
}}
