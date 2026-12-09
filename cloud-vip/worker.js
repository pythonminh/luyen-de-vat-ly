// Online VIP service. No public source files or passwords are bundled.
const ORIGIN="https://pythonminh.github.io";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const encoder=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const random=()=>hex(crypto.getRandomValues(new Uint8Array(24)));
const digest=async s=>hex(await crypto.subtle.digest("SHA-256",encoder.encode(s)));
function equal(a,b){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
function reply(data,status=200){return Response.json(data,{status,headers:{...headers,"Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin"}})}
function fail(message,status=400){return reply({error:message},status)}
function bearer(req){return req.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/)?.[1]||""}
async function admin(req,env){const key=bearer(req);return !!env.ADMIN_SECRET&&env.ADMIN_SECRET.length>=24&&key.length<=256&&equal(await digest(key),await digest(env.ADMIN_SECRET))}

const isHex=(v,n)=>typeof v==="string"&&v.length===n&&/^[a-f0-9]+$/.test(v);
const device=req=>{const v=req.headers.get("X-VIP-Device");return isHex(v,64)?v:""};
async function member(req,env){
 const t=bearer(req),d=device(req);if(!isHex(t,48)||!d)return null;
 const now=Date.now(),dh=await digest(d);
 const v=await env.DB.prepare("SELECT v.id,v.name,MIN(v.expires,s.expires) AS expires FROM vip_device_sessions s JOIN vip_codes v ON s.vip_id=v.id JOIN vip_devices b ON b.vip_id=v.id AND b.device_hash=s.device_hash WHERE s.token_hash=? AND s.device_hash=? AND s.expires>? AND v.expires>? AND v.revoked=0").bind(await digest(t),dh,now,now).first();
 if(v)await env.DB.prepare("UPDATE vip_devices SET last_seen=? WHERE vip_id=? AND device_hash=? AND last_seen<?").bind(now,v.id,dh,now-60000).run();
 return v;
}
async function loginDevice(req,env,x){
 const code=String(x.code||"").trim().toLowerCase(),d=device(req);
 if(!isHex(code,48))return fail("Mã VIP không hợp lệ",401);
 if(!d)return fail("Hãy mở phiên bản website mới có khóa thiết bị.",400);
 const now=Date.now(),dh=await digest(d),v=await env.DB.prepare("SELECT id,name,expires FROM vip_codes WHERE code_hash=? AND expires>? AND revoked=0").bind(await digest(code),now).first();
 if(!v)return fail("Mã VIP không hợp lệ hoặc hết hạn",401);
 await env.DB.prepare("INSERT OR IGNORE INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT id,?,?,?,? FROM vip_codes WHERE id=? AND revoked=0 AND expires>?").bind(dh,(req.headers.get("User-Agent")||"").slice(0,250),now,now,v.id,now).run();
 const bound=await env.DB.prepare("SELECT device_hash FROM vip_devices WHERE vip_id=?").bind(v.id).first();
 if(!bound)return fail("Thiết bị đã gắn với mã VIP khác.",409);
 if(!equal(bound.device_hash,dh))return fail("Mã đã kích hoạt trên máy khác. Không được đổi thiết bị.",403);
 const token=random(),expires=Math.min(v.expires,now+86400000);
 const result=await env.DB.prepare("INSERT INTO vip_device_sessions(token_hash,vip_id,device_hash,expires) SELECT ?,v.id,b.device_hash,? FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id WHERE v.id=? AND b.device_hash=? AND v.revoked=0 AND v.expires>?").bind(await digest(token),expires,v.id,dh,now).run();
 if(result.meta?.changes!==1)return fail("Mã đã bị khóa hoặc hết hạn.",403);
 return reply({token,name:v.name,expires,deviceBound:true});
}
const backupSelect="SELECT v.id,v.code_hash,v.name,v.created,v.expires,v.revoked,b.device_hash,b.device_label,b.bound_at,b.last_seen FROM vip_codes v LEFT JOIN vip_devices b ON b.vip_id=v.id ORDER BY v.id LIMIT 1001";
const listSelect="SELECT v.id,v.name,v.expires,v.revoked,substr(b.device_hash,1,12) AS device_ref,b.device_label,b.bound_at,b.last_seen FROM vip_codes v LEFT JOIN vip_devices b ON v.id=b.vip_id ORDER BY v.created DESC LIMIT 1001";
function normalizeBackup(x){
 if(!x||x.format!=="lhm-vip-backup-v1"||!Array.isArray(x.codes)||x.codes.length>1000)throw Error("JSON sai định dạng hoặc quá 1000 mã.");
 const ids=new Set(),hashes=new Set(),devices=new Set(),ts=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
 return x.codes.map(v=>{
  if(!v||!isHex(v.id,48)||!isHex(v.code_hash,64)||typeof v.name!=="string"||!v.name.trim()||v.name.length>100||!ts(v.created)||!ts(v.expires)||v.expires<v.created||![0,1].includes(v.revoked))throw Error("Bản ghi VIP không hợp lệ.");
  if(ids.has(v.id)||hashes.has(v.code_hash))throw Error("Trùng ID hoặc mã đăng nhập trong JSON.");
  ids.add(v.id);hashes.add(v.code_hash);
  const row={id:v.id,code_hash:v.code_hash,name:v.name,created:v.created,expires:v.expires,revoked:v.revoked,device_hash:null,device_label:null,bound_at:null,last_seen:null};
  if(v.device_hash!==null&&v.device_hash!==undefined){
   if(!isHex(v.device_hash,64)||devices.has(v.device_hash)||!ts(v.bound_at)||!ts(v.last_seen)||v.last_seen<v.bound_at||typeof v.device_label!=="string"||v.device_label.length>250)throw Error("Thiết bị trùng hoặc không hợp lệ.");
   devices.add(v.device_hash);Object.assign(row,{device_hash:v.device_hash,device_label:v.device_label,bound_at:v.bound_at,last_seen:v.last_seen});
  }
  return row;
 });
}
async function restoreBackup(env,x){
 let incoming;try{incoming=normalizeBackup(x.backup)}catch(e){return fail(e.message)}
 const {results:current}=await env.DB.prepare(backupSelect).all();
 if(current.length>1000)return fail("Danh sách vượt giới hạn 1000; dùng sao lưu D1.",409);
 const ids=new Map(current.map(v=>[v.id,v])),hashes=new Set(current.map(v=>v.code_hash)),devices=new Set(current.map(v=>v.device_hash).filter(Boolean));
 const added=[],conflicts=[];let skipped=0;
 for(const v of incoming){
  const old=ids.get(v.id);
  if(old){if(["code_hash","device_hash","name","expires","revoked"].every(k=>old[k]===v[k]))skipped++;else conflicts.push({id:v.id,name:v.name,reason:"Đã có dữ liệu khác; không ghi đè."});continue}
  if(hashes.has(v.code_hash)||v.device_hash&&devices.has(v.device_hash)){conflicts.push({id:v.id,name:v.name,reason:"Mã hoặc thiết bị đã thuộc tài khoản khác."});continue}
  added.push(v);
 }
 if(conflicts.length)return reply({error:"Có xung đột; chưa thay đổi dữ liệu.",conflicts,added:0,skipped},409);
 if(x.preview===true)return reply({preview:true,added:added.length,skipped});
 if(x.confirm!=="RESTORE_MISSING_ONLY")return fail("Cần xác nhận khôi phục.");
 if(added.length){
  const j=JSON.stringify(added);
  // Two statements in one D1 batch; uniqueness conflicts roll back both.
  await env.DB.batch([
   env.DB.prepare("INSERT INTO vip_codes(id,code_hash,name,created,expires,revoked) SELECT json_extract(value,'$.id'),json_extract(value,'$.code_hash'),json_extract(value,'$.name'),json_extract(value,'$.created'),json_extract(value,'$.expires'),json_extract(value,'$.revoked') FROM json_each(?)").bind(j),
   env.DB.prepare("INSERT INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT json_extract(value,'$.id'),json_extract(value,'$.device_hash'),json_extract(value,'$.device_label'),json_extract(value,'$.bound_at'),json_extract(value,'$.last_seen') FROM json_each(?) WHERE json_extract(value,'$.device_hash') IS NOT NULL").bind(j)
  ]);
 }
 return reply({added:added.length,skipped});
}

const dashboard="<!doctype html><html lang=\"vi\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>ADMIN VIP · Lớp Học Thầy Minh</title><style>*{box-sizing:border-box}body{max-width:1100px;margin:20px auto;padding:14px;font:15px/1.5 system-ui;color:#17324d;background:#f2f6fb}h1{font-size:24px}h2{font-size:19px;margin-top:0}section{background:#fff;padding:18px;border:1px solid #d6e1ec;border-radius:12px;margin:12px 0}input,button,textarea{font:inherit;padding:9px;border:1px solid #b6c8da;border-radius:7px}input,textarea{width:100%;margin:4px 0 10px}button{background:#175c9f;color:white;cursor:pointer;margin:3px}button:disabled{opacity:.5}pre{white-space:pre-wrap;overflow-wrap:anywhere}label{display:block}small{color:#64748b}.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.card{padding:12px;border:1px solid #dae5ef;border-radius:8px;margin:8px 0}.muted{color:#64748b;font-size:13px}.danger{background:#a12626}#code{user-select:all}#status{white-space:pre-wrap;color:#164c7e}</style><h1>Lớp Học Thầy Minh · ADMIN VIP</h1><section><label>Khóa ADMIN<input type=\"password\" id=\"secret\" autocomplete=\"off\"></label><div class=\"row\"><button id=\"login\">Đăng nhập / làm mới</button><button id=\"logout\" hidden>Đăng xuất</button></div><p id=\"status\" role=\"status\"></p></section><main id=\"manage\" hidden><section><h2>Cấp mã VIP</h2><label>Tên học viên<input id=\"name\" maxlength=\"100\"></label><label>Số ngày hiệu lực<input id=\"days\" type=\"number\" min=\"1\" max=\"366\" value=\"30\"></label><button id=\"create\">Tạo mã</button><pre id=\"code\"></pre><button id=\"saveCode\" hidden>Lưu mã vừa cấp (.json)</button><p class=\"muted\">Mã gốc chỉ hiện khi tạo hoặc cấp lại. Hãy lưu riêng, không công khai. Một hồ sơ trình duyệt chỉ gắn một mã VIP.</p></section><section><h2>Danh sách VIP và thiết bị</h2><input id=\"search\" placeholder=\"Tìm tên học viên hoặc mã nhận diện thiết bị\"><div id=\"list\"></div></section><section><h2>Sao lưu & khôi phục JSON</h2><div class=\"row\"><button id=\"export\">Tải JSON sao lưu</button><button id=\"view\">Xem JSON</button></div><p class=\"muted\">Bản sao lưu chứa hash mã đăng nhập và liên kết thiết bị, không chứa phiên đăng nhập hay mã gốc. Lưu ở nơi riêng tư. Khôi phục chỉ bổ sung hồ sơ thiếu, không ghi đè dữ liệu đang có.</p><label>Chọn JSON<input type=\"file\" id=\"file\" accept=\".json,application/json\"></label><textarea id=\"backup\" rows=\"8\" placeholder=\"Dán JSON sao lưu tại đây\"></textarea><button id=\"preview\">Kiểm tra trước khi khôi phục</button><button id=\"restore\" disabled>Khôi phục hồ sơ thiếu</button><pre id=\"backupStatus\" role=\"status\"></pre></section><section><h2>Nạp lời giải riêng tư</h2><textarea id=\"records\" rows=\"5\" placeholder='[{\"id\":\"ma-cau\",\"answer\":\"A\",\"solution\":\"...\"}]'></textarea><button id=\"import\">Nạp tối đa 50 câu</button></section></main><script>\nlet secret=\"\",codes=[],lastCode=null,checked=null,busy=false;const $=id=>document.getElementById(id);\nasync function api(path,body){const r=await fetch(path,{method:body===undefined?\"GET\":\"POST\",cache:\"no-store\",headers:{Authorization:\"Bearer \"+secret,\"Content-Type\":\"application/json\"},...(body===undefined?{}:{body:JSON.stringify(body)})});const x=await r.json();if(!r.ok)throw Error(x.error+(x.conflicts?\"\\n\"+x.conflicts.map(v=>v.name+\": \"+v.reason).join(\"\\n\"):\"\"));return x}\nfunction status(s){$(\"status\").textContent=s}\nfunction download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:\"application/json\"}));const a=document.createElement(\"a\");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}\nfunction btn(parent,label,fn,cls){const b=document.createElement(\"button\");b.textContent=label;if(cls)b.className=cls;b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await fn()}catch(e){status(e.message)}finally{busy=false;b.disabled=false}};parent.append(b);return b}\nfunction showCode(x,name){lastCode={format:\"lhm-vip-issued-code-v1\",name,id:x.id,code:x.code,expires:x.expires};$(\"code\").textContent=x.code;$(\"saveCode\").hidden=false}\nfunction render(){const q=$(\"search\").value.toLowerCase();$(\"list\").replaceChildren();for(const x of codes.filter(x=>(x.name+\" \"+(x.device_ref||\"\")).toLowerCase().includes(q))){\n const card=document.createElement(\"div\");card.className=\"card\";const title=document.createElement(\"strong\");title.textContent=x.name+\" · \"+(x.revoked?\"Đã khóa\":x.expires<=Date.now()?\"Hết hạn\":\"Hoạt động\");card.append(title);\n const info=document.createElement(\"p\");info.className=\"muted\";info.textContent=\"Hết hạn: \"+new Date(x.expires).toLocaleString(\"vi-VN\")+\" · \"+(x.device_ref?\"Thiết bị \"+x.device_ref+\" · Kích hoạt \"+new Date(x.bound_at).toLocaleString(\"vi-VN\")+\" · Gần nhất \"+new Date(x.last_seen).toLocaleString(\"vi-VN\")+\" · \"+x.device_label:\"Chưa kích hoạt\");card.append(info);\n btn(card,\"Sửa tên / hạn\",async()=>{const name=prompt(\"Tên học viên\",x.name);if(name===null)return;const days=prompt(\"Số ngày hiệu lực tính từ hôm nay; để trống giữ nguyên\", \"\");if(days===null)return;await api(\"/api/admin/edit\",{id:x.id,name,expires:days.trim()===\"\"?x.expires:Date.now()+Number(days)*86400000});await list()});\n btn(card,x.revoked?\"Mở khóa\":\"Khóa\",async()=>{if(!confirm(\"Thay đổi trạng thái VIP của \"+x.name+\"?\"))return;await api(\"/api/admin/revoke\",{id:x.id,revoked:!x.revoked});await list()});\n btn(card,\"Cấp lại mã\",async()=>{if(!confirm(\"Cấp mã mới cho \"+x.name+\"? Mã cũ và phiên cũ mất hiệu lực, thiết bị giữ nguyên.\"))return;showCode(await api(\"/api/admin/rotate\",{id:x.id}),x.name);$(\"code\").scrollIntoView({block:\"center\"});await list()},\"danger\");\n $(\"list\").append(card)}}\nasync function list(){const r=await api(\"/api/admin/list\");codes=r.codes;render();status(\"Đã xác thực ADMIN · \"+codes.length+\" hồ sơ\")}\n$(\"login\").onclick=async()=>{secret=$(\"secret\").value||secret;try{await list();$(\"manage\").hidden=false;$(\"logout\").hidden=false;$(\"secret\").value=\"\"}catch(e){secret=\"\";$(\"manage\").hidden=true;status(e.message)}};\n$(\"logout\").onclick=()=>{secret=\"\";codes=[];lastCode=null;checked=null;$(\"backup\").value=\"\";$(\"code\").textContent=\"\";$(\"saveCode\").hidden=true;$(\"restore\").disabled=true;$(\"manage\").hidden=true;$(\"logout\").hidden=true;$(\"list\").replaceChildren();status(\"Đã đăng xuất\")};\n$(\"search\").oninput=render;$(\"create\").onclick=async()=>{try{showCode(await api(\"/api/admin/create\",{name:$(\"name\").value,days:Number($(\"days\").value)}),$(\"name\").value);await list()}catch(e){status(e.message)}};\n$(\"saveCode\").onclick=()=>{if(lastCode)download(lastCode,\"vip-issued-\"+lastCode.id.slice(0,12)+\".json\")};\n$(\"export\").onclick=async()=>{try{download(await api(\"/api/admin/export\"),\"vip-backup-\"+new Date().toISOString().slice(0,10)+\".json\")}catch(e){status(e.message)}};\nfunction invalid(){checked=null;$(\"restore\").disabled=true}\n$(\"view\").onclick=async()=>{try{$(\"backup\").value=JSON.stringify(await api(\"/api/admin/export\"),null,2);invalid()}catch(e){status(e.message)}};\n$(\"backup\").oninput=invalid;$(\"file\").onchange=async()=>{invalid();const f=$(\"file\").files[0];if(!f)return;if(f.size>1000000){status(\"File quá lớn\");return}$(\"backup\").value=await f.text()};\n$(\"preview\").onclick=async()=>{invalid();try{const raw=$(\"backup\").value,r=await api(\"/api/admin/restore\",{backup:JSON.parse(raw),preview:true});checked=raw;$(\"backupStatus\").textContent=\"Có thể thêm \"+r.added+\" hồ sơ; bỏ qua \"+r.skipped+\" hồ sơ giống hệt.\";$(\"restore\").disabled=r.added===0}catch(e){$(\"backupStatus\").textContent=e.message}};\n$(\"restore\").onclick=async()=>{if(checked!==$(\"backup\").value||!confirm(\"Khôi phục các hồ sơ thiếu? Không ghi đè hồ sơ hiện có.\"))return;$(\"restore\").disabled=true;try{const r=await api(\"/api/admin/restore\",{backup:JSON.parse(checked),confirm:\"RESTORE_MISSING_ONLY\"});$(\"backupStatus\").textContent=\"Đã thêm \"+r.added+\"; bỏ qua \"+r.skipped;await list()}catch(e){$(\"backupStatus\").textContent=e.message}finally{invalid()}};\n$(\"import\").onclick=async()=>{try{const r=await api(\"/api/admin/import\",{records:JSON.parse($(\"records\").value)});status(\"Đã lưu \"+r.count+\" câu.\")}catch(e){status(e.message)}};\n</script></html>";
export default {async fetch(req,env){
 const u=new URL(req.url),p=u.pathname;
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{...headers,"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, Content-Type, X-VIP-Device","Access-Control-Max-Age":"600"}});
 if(p==="/admin"&&req.method==="GET")return new Response(dashboard,{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"}});
 if(p==="/"&&req.method==="GET")return reply({service:"Lop Hoc Thay Minh VIP",ready:!!env.DB&&!!env.ADMIN_SECRET,deviceBindingVersion:1,jsonAdminVersion:1});
 if(!env.DB||!env.ADMIN_SECRET||env.ADMIN_SECRET.length<24)return fail("Chưa cấu hình máy chủ VIP.",503);
 try{
  if(p.startsWith("/api/admin/")&&!await admin(req,env))return fail("Không có quyền ADMIN",403);
  if(p==="/api/admin/list"&&req.method==="GET"){const r=await env.DB.prepare(listSelect).all();if(r.results.length>1000)return fail("Quá 1000 hồ sơ; dùng D1 Console.",409);return reply({codes:r.results})}
  if(p==="/api/admin/export"&&req.method==="GET"){const r=await env.DB.prepare(backupSelect).all();if(r.results.length>1000)return fail("Quá 1000 hồ sơ; dùng D1 Console.",409);return reply({format:"lhm-vip-backup-v1",exportedAt:Date.now(),codes:r.results})}
  if(req.method==="GET"&&p==="/api/vip/status"){const v=await member(req,env);return v?reply({vip:true,name:v.name,expires:v.expires,deviceBound:true}):fail("VIP chưa đăng nhập hoặc hết hạn",401)}
  if(req.method!=="POST")return fail("Không tìm thấy",404);
  const raw=await req.text();if(raw.length>1000000)return fail("Dữ liệu quá lớn",413);
  let x;try{x=JSON.parse(raw)}catch{return fail("Dữ liệu không hợp lệ")}
  if(!x||typeof x!=="object"||Array.isArray(x))return fail("Dữ liệu không hợp lệ");
  if(p==="/api/admin/restore")return await restoreBackup(env,x);
  if(p==="/api/admin/edit"){const name=String(x.name||"").trim();if(!isHex(x.id,48)||!name||name.length>100||!Number.isSafeInteger(x.expires)||x.expires<0||x.expires>Date.now()+3660*86400000)return fail("Thông tin không hợp lệ");const r=await env.DB.prepare("UPDATE vip_codes SET name=?,expires=? WHERE id=? AND created<=?").bind(name,x.expires,x.id,x.expires).run();if(r.meta?.changes!==1)return fail("Không tìm thấy mã hoặc thời hạn sai",404);return reply({ok:true})}
  if(p==="/api/admin/rotate"){if(!isHex(x.id,48))return fail("ID không hợp lệ");const v=await env.DB.prepare("SELECT id,expires FROM vip_codes WHERE id=?").bind(x.id).first();if(!v)return fail("Không tìm thấy mã",404);const code=random();await env.DB.batch([env.DB.prepare("UPDATE vip_codes SET code_hash=? WHERE id=?").bind(await digest(code),v.id),env.DB.prepare("DELETE FROM sessions WHERE vip_id=?").bind(v.id),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(v.id)]);return reply({id:v.id,code,expires:v.expires})}
  if(p==="/api/admin/create"){const name=String(x.name||"").trim(),days=x.days;if(!name||name.length>100||!Number.isInteger(days)||days<1||days>366)return fail("Tên hoặc thời hạn không hợp lệ");const code=random(),id=random(),now=Date.now();await env.DB.prepare("INSERT INTO vip_codes(id,code_hash,name,created,expires,revoked) VALUES(?,?,?,?,?,0)").bind(id,await digest(code),name,now,now+days*86400000).run();return reply({id,code,expires:now+days*86400000})}
  if(p==="/api/admin/revoke"){if(typeof x.revoked!=="boolean"||! /^[a-f0-9]{48}$/.test(x.id||""))return fail("Mã không hợp lệ");await env.DB.prepare("UPDATE vip_codes SET revoked=? WHERE id=?").bind(x.revoked?1:0,x.id).run();if(x.revoked)await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE vip_id=?").bind(x.id),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(x.id)]);return reply({ok:true})}
  if(p==="/api/admin/import"){if(!Array.isArray(x.records)||!x.records.length||x.records.length>50)return fail("Chọn 1–50 câu");const statements=[];for(const q of x.records){if(!q||typeof q.id!=="string"||! /^[A-Za-z0-9_:.~-]{1,200}$/.test(q.id)||typeof q.answer!=="string"||q.answer.length>2000||typeof q.solution!=="string"||q.solution.length>100000)return fail("Câu không hợp lệ");statements.push(env.DB.prepare("INSERT INTO reviews(id,answer,solution) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET answer=excluded.answer,solution=excluded.solution").bind(q.id,q.answer,q.solution))}await env.DB.batch(statements);return reply({count:statements.length})}
  if(p==="/api/vip/login")return await loginDevice(req,env,x);
  if(p==="/api/vip/logout"){const token=bearer(req),d=device(req);if(isHex(token,48)&&d)await env.DB.prepare("DELETE FROM vip_device_sessions WHERE token_hash=? AND device_hash=?").bind(await digest(token),await digest(d)).run();return reply({ok:true})}
  if(p==="/api/vip/review"){if(!await member(req,env))return fail("Chỉ VIP được xem lời giải",403);if(typeof x.id!=="string"||x.id.length>200)return fail("Mã câu không hợp lệ");const q=await env.DB.prepare("SELECT answer,solution FROM reviews WHERE id=?").bind(x.id).first();return q?reply(q):fail("Chưa có lời giải riêng tư cho câu này",404)}
  return fail("Không tìm thấy",404)
 }catch{return fail("Lỗi máy chủ VIP. Kiểm tra cấu hình D1.",500)}
}};