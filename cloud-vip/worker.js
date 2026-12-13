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
function normalizePhone(raw){if(typeof raw!=="string")return "";let s=raw.trim().replace(/[\s.()-]/g,"");if(s.startsWith("+84"))s="0"+s.slice(3);else if(/^84\d{9}$/.test(s))s="0"+s.slice(2);return /^0[35789]\d{8}$/.test(s)?s:""}
async function member(req,env){
 const t=bearer(req),d=device(req);if(!isHex(t,48)||!d)return null;
 const now=Date.now(),dh=await digest(d);
 const v=await env.DB.prepare("SELECT v.id,v.name,p.phone,substr(b.device_hash,1,12) AS device_ref,MIN(v.expires,s.expires) AS expires FROM vip_device_sessions s JOIN vip_codes v ON s.vip_id=v.id JOIN vip_devices b ON b.vip_id=v.id AND b.device_hash=s.device_hash LEFT JOIN vip_phones p ON p.vip_id=v.id WHERE s.token_hash=? AND s.device_hash=? AND s.expires>? AND v.expires>? AND v.revoked=0").bind(await digest(t),dh,now,now).first();
 if(v)await env.DB.prepare("UPDATE vip_devices SET last_seen=? WHERE vip_id=? AND device_hash=? AND last_seen<?").bind(now,v.id,dh,now-60000).run();
 return v;
}

async function pinInit(env){
 await env.DB.batch([env.DB.prepare("CREATE TABLE IF NOT EXISTS vip_pins (vip_id TEXT PRIMARY KEY, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, changed INTEGER NOT NULL)"),env.DB.prepare("CREATE TABLE IF NOT EXISTS vip_pin_limits (scope TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL)")]);
}
async function pinHash(env,pin,salt){
 const k=await crypto.subtle.importKey("raw",encoder.encode(pin+":"+env.ADMIN_SECRET),"PBKDF2",false,["deriveBits"]);
 return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:encoder.encode(salt),iterations:100000},k,256));
}
async function pinLimit(env,scope,max){
 const now=Date.now(),cut=now-900000;
 const r=await env.DB.prepare("INSERT INTO vip_pin_limits(scope,window_start,attempts) VALUES(?,?,1) ON CONFLICT(scope) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END WHERE window_start<=? OR attempts<?").bind(scope,now,cut,cut,cut,max).run();
 return r.meta?.changes===1;
}
async function issuePin(env,x){
 if(!isHex(x.id,48))return fail("ID không hợp lệ");
 const v=await env.DB.prepare("SELECT v.id,p.phone FROM vip_codes v JOIN vip_phones p ON p.vip_id=v.id WHERE v.id=? AND v.revoked=0 AND v.expires>?").bind(x.id,Date.now()).first();
 if(!v)return fail("Cần hồ sơ VIP còn hạn và có số điện thoại.",404);
 let n;do{n=crypto.getRandomValues(new Uint32Array(1))[0]}while(n>=4294000000);
 const pin=String(n%1000000).padStart(6,"0"),salt=random(),hash=await pinHash(env,pin,salt);
 await env.DB.batch([env.DB.prepare("INSERT INTO vip_pins(vip_id,salt,pin_hash,changed) VALUES(?,?,?,?) ON CONFLICT(vip_id) DO UPDATE SET salt=excluded.salt,pin_hash=excluded.pin_hash,changed=excluded.changed").bind(v.id,salt,hash,Date.now()),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(v.id)]);
 return reply({pin,phone:v.phone,id:v.id});
}
async function loginPin(req,env,x){
 const phone=normalizePhone(x.phone),pin=String(x.pin||""),d=device(req);
 if(!phone||!/^\d{6}$/.test(pin)||!d)return fail("Nhập đúng số điện thoại và PIN 6 số.",400);
 const ip=req.headers.get("CF-Connecting-IP")||"unknown";
 if(!await pinLimit(env,"ip:"+await digest(ip),40)||!await pinLimit(env,"phone:"+await digest(phone),5))return fail("Thử quá nhiều lần. Hãy thử lại sau 15 phút.",429);
 const now=Date.now(),dh=await digest(d);
 const v=await env.DB.prepare("SELECT v.id,v.name,v.expires,p.phone,k.salt,k.pin_hash FROM vip_phones p JOIN vip_codes v ON v.id=p.vip_id JOIN vip_pins k ON k.vip_id=v.id WHERE p.phone=? AND v.revoked=0 AND v.expires>?").bind(phone,now).first();
 const hash=await pinHash(env,pin,v?.salt||"invalid-account");
 if(!v||!equal(hash,v.pin_hash))return fail("SĐT hoặc PIN không đúng, hoặc VIP hết hạn.",401);
 await env.DB.prepare("INSERT OR IGNORE INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT v.id,?,?,?,? FROM vip_codes v JOIN vip_pins k ON k.vip_id=v.id JOIN vip_phones p ON p.vip_id=v.id WHERE v.id=? AND k.pin_hash=? AND p.phone=? AND v.revoked=0 AND v.expires>?").bind(dh,(req.headers.get("User-Agent")||"").slice(0,250),now,now,v.id,hash,phone,now).run();
 const token=random(),expires=Math.min(v.expires,now+(x.remember===true?90:1)*86400000);
 const out=await env.DB.prepare("INSERT INTO vip_device_sessions(token_hash,vip_id,device_hash,expires) SELECT ?,v.id,b.device_hash,? FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id JOIN vip_pins k ON k.vip_id=v.id JOIN vip_phones p ON p.vip_id=v.id WHERE v.id=? AND b.device_hash=? AND k.pin_hash=? AND p.phone=? AND v.revoked=0 AND v.expires>?").bind(await digest(token),expires,v.id,dh,hash,phone,now).run();
 if(out.meta?.changes!==1)return fail("Thiết bị chưa được duyệt. Liên hệ thầy để khôi phục VIP.",403);
 return reply({token,name:v.name,expires,deviceBound:true,deviceRef:dh.slice(0,12),phone});
}

async function loginDevice(req,env,x){
 const code=String(x.code||"").trim().toLowerCase(),d=device(req);
 if(!isHex(code,48))return fail("Mã VIP không hợp lệ",401);
 if(!d)return fail("Hãy mở phiên bản website mới có khóa thiết bị.",400);
 const now=Date.now(),dh=await digest(d),ch=await digest(code),phone=normalizePhone(x.phone),v=await env.DB.prepare("SELECT v.id,v.name,v.expires,p.phone FROM vip_codes v LEFT JOIN vip_phones p ON p.vip_id=v.id WHERE v.code_hash=? AND v.expires>? AND v.revoked=0").bind(ch,now).first();
 if(!v||v.phone&&v.phone!==phone)return fail("Số điện thoại hoặc mã VIP không đúng / hết hạn.",401);
 if(!v.phone&&x.phone&&!phone)return fail("Số điện thoại không hợp lệ.",400);
 await env.DB.prepare("INSERT OR IGNORE INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT id,?,?,?,? FROM vip_codes WHERE id=? AND code_hash=? AND revoked=0 AND expires>? AND NOT EXISTS (SELECT 1 FROM vip_phones p WHERE p.vip_id=vip_codes.id AND p.phone<>?)").bind(dh,(req.headers.get("User-Agent")||"").slice(0,250),now,now,v.id,ch,now,phone).run();
 const bound=await env.DB.prepare("SELECT device_hash FROM vip_devices WHERE vip_id=?").bind(v.id).first();
 if(!bound)return fail("Thiết bị đã gắn với mã VIP khác.",409);
 if(!equal(bound.device_hash,dh))return fail("Mã đã kích hoạt trên máy khác. Không được đổi thiết bị.",403);
 const token=random(),expires=Math.min(v.expires,now+86400000);
 const result=await env.DB.prepare("INSERT INTO vip_device_sessions(token_hash,vip_id,device_hash,expires) SELECT ?,v.id,b.device_hash,? FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id WHERE v.id=? AND b.device_hash=? AND v.code_hash=? AND v.revoked=0 AND v.expires>? AND NOT EXISTS (SELECT 1 FROM vip_phones p WHERE p.vip_id=v.id AND p.phone<>?)").bind(await digest(token),expires,v.id,dh,ch,now,phone).run();
 if(result.meta?.changes!==1)return fail("Mã đã bị khóa hoặc hết hạn.",403);
 return reply({token,name:v.name,expires,deviceBound:true,deviceRef:dh.slice(0,12),phone:v.phone||null});
}

const REQUEST_PREFIX="https://lop-hocthayminh-vip.lienminh102.workers.dev/admin#request=";
function requestId(value){if(typeof value!=="string")return "";const s=value.trim(),id=s.startsWith(REQUEST_PREFIX)?s.slice(REQUEST_PREFIX.length):s;return isHex(id,48)?id:""}
function registrationLink(id){return REQUEST_PREFIX+id}
async function registerRequest(req,env,x){
 const d=device(req),name=typeof x.name==="string"?x.name.trim():"",phone=normalizePhone(x.phone);
 if(!d||!name||name.length>100||!phone)return fail("Nhập họ tên và số điện thoại hợp lệ trên trình duyệt sẽ sử dụng.",400);
 const dh=await digest(d),now=Date.now();
 if(await env.DB.prepare("SELECT vip_id FROM vip_devices WHERE device_hash=?").bind(dh).first())return fail("Máy này đã có hồ sơ VIP. Hãy liên hệ thầy để cấp lại mã.",409);
 const old=await env.DB.prepare("SELECT id,name,phone,created,expires,approved_vip_id FROM vip_requests WHERE device_hash=?").bind(dh).first();
 if(old?.approved_vip_id)return fail("Yêu cầu đã được duyệt. Hãy liên hệ thầy nếu chưa nhận CODE.",409);
 if(old&&old.expires>now&&old.name===name&&old.phone===phone)return reply({link:registrationLink(old.id),deviceRef:dh.slice(0,12).toUpperCase(),expires:old.expires});
 if(old&&now-old.created<30000)return fail("Vui lòng thử lại sau 30 giây.",429);
 const id=random(),expires=now+7*86400000,label=(req.headers.get("User-Agent")||"").slice(0,250);
 await env.DB.prepare("INSERT INTO vip_requests(id,device_hash,name,phone,device_label,created,expires) VALUES(?,?,?,?,?,?,?) ON CONFLICT(device_hash) DO UPDATE SET id=excluded.id,name=excluded.name,phone=excluded.phone,device_label=excluded.device_label,created=excluded.created,expires=excluded.expires WHERE vip_requests.approved_vip_id IS NULL AND vip_requests.created<=?").bind(id,dh,name,phone,label,now,expires,now-30000).run();
 const row=await env.DB.prepare("SELECT id,name,phone,expires,approved_vip_id FROM vip_requests WHERE device_hash=?").bind(dh).first();
 if(!row||row.approved_vip_id||row.name!==name||row.phone!==phone||row.expires<=now)return fail("Yêu cầu đã thay đổi. Hãy thử lại.",409);
 return reply({link:registrationLink(row.id),deviceRef:dh.slice(0,12).toUpperCase(),expires:row.expires});
}
async function inspectRequest(env,x){
 const id=requestId(x.link);if(!id)return fail("Link đăng ký không hợp lệ.");
 const r=await env.DB.prepare("SELECT id,name,phone,substr(device_hash,1,12) AS device_ref,device_label,created,expires,approved_vip_id FROM vip_requests WHERE id=?").bind(id).first();
 if(!r)return fail("Không tìm thấy yêu cầu.",404);
 if(r.approved_vip_id)return fail("Yêu cầu đã được duyệt; tìm hồ sơ theo số điện thoại để cấp lại CODE.",409);
 if(r.expires<=Date.now())return fail("Link đã hết hạn. Yêu cầu học sinh tạo link mới.",410);
 return reply({request:r});
}
async function approveRequest(env,x){
 const id=requestId(x.link),days=x.days;
 if(!id||!Number.isInteger(days)||days<1||days>366)return fail("Link hoặc thời hạn không hợp lệ.");
 const r=await env.DB.prepare("SELECT id,name,phone,device_hash,device_label,expires,approved_vip_id FROM vip_requests WHERE id=?").bind(id).first(),now=Date.now();
 if(!r||r.approved_vip_id||r.expires<=now)return fail("Yêu cầu không còn hiệu lực.",409);
 if(await env.DB.prepare("SELECT vip_id FROM vip_phones WHERE phone=?").bind(r.phone).first())return fail("Số điện thoại đã có hồ sơ VIP. Không cấp trùng.",409);
 if(await env.DB.prepare("SELECT vip_id FROM vip_devices WHERE device_hash=?").bind(r.device_hash).first())return fail("Máy đã có hồ sơ VIP. Không cấp trùng.",409);
 const code=random(),expires=now+days*86400000,ch=await digest(code);
 try{await env.DB.batch([
 env.DB.prepare("INSERT INTO vip_codes(id,code_hash,name,created,expires,revoked) SELECT id,?,name,?,?,0 FROM vip_requests WHERE id=? AND approved_vip_id IS NULL AND expires>?").bind(ch,now,expires,id,now),
 env.DB.prepare("INSERT INTO vip_phones(vip_id,phone) VALUES(?,?)").bind(id,r.phone),
 env.DB.prepare("INSERT INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) VALUES(?,?,?,?,?)").bind(id,r.device_hash,r.device_label,now,now),
 env.DB.prepare("UPDATE vip_requests SET approved_vip_id=? WHERE id=? AND approved_vip_id IS NULL").bind(id,id)
 ])}catch{return fail("Không thể duyệt: yêu cầu, số điện thoại hoặc máy đã có hồ sơ. Kiểm tra danh sách VIP.",409)}
 return reply({id,name:r.name,phone:r.phone,code,expires,deviceRef:r.device_hash.slice(0,12).toUpperCase()});
}


const RECOVERY_PREFIX="https://lop-hocthayminh-vip.lienminh102.workers.dev/admin#recover=";
function recoveryId(value){if(typeof value!=="string")return "";const s=value.trim(),id=s.startsWith(RECOVERY_PREFIX)?s.slice(RECOVERY_PREFIX.length):s;return isHex(id,48)?id:""}
async function requestRecovery(req,env,x){
 const d=device(req),code=typeof x.code==="string"?x.code.trim().toLowerCase():"",phone=normalizePhone(x.phone);
 if(!d||!isHex(code,48))return fail("Nhập CODE hợp lệ trên trình duyệt muốn sử dụng.",400);
 const now=Date.now(),dh=await digest(d),ch=await digest(code);
 const v=await env.DB.prepare("SELECT v.id,v.name,p.phone,b.device_hash FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id LEFT JOIN vip_phones p ON p.vip_id=v.id WHERE v.code_hash=? AND v.revoked=0 AND v.expires>?").bind(ch,now).first();
 if(!v||v.phone&&v.phone!==phone)return fail("Số điện thoại hoặc CODE không đúng / hết hạn.",401);
 if(equal(v.device_hash,dh))return fail("Đây là máy đã đăng ký. Hãy đăng nhập trực tiếp.",409);
 if(await env.DB.prepare("SELECT vip_id FROM vip_devices WHERE device_hash=?").bind(dh).first())return fail("Trình duyệt này đã thuộc một hồ sơ VIP khác.",409);
 const old=await env.DB.prepare("SELECT id,old_hash,new_hash,code_hash,created,expires FROM vip_recovery WHERE vip_id=? AND approved_at IS NULL").bind(v.id).first();
 if(old&&old.expires>now&&old.new_hash===dh&&old.old_hash===v.device_hash&&old.code_hash===ch)return reply({link:RECOVERY_PREFIX+old.id,deviceRef:dh.slice(0,12).toUpperCase(),expires:old.expires});
 if(old&&now-old.created<30000)return fail("Đã có yêu cầu gần đây. Thử lại sau 30 giây.",429);
 const id=random(),expires=now+86400000,label=(req.headers.get("User-Agent")||"").slice(0,250);
 await env.DB.prepare("INSERT INTO vip_recovery(id,vip_id,old_hash,new_hash,new_label,code_hash,created,expires) SELECT ?,v.id,b.device_hash,?,?,?,?,? FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id WHERE v.id=? AND v.code_hash=? AND v.revoked=0 AND v.expires>? AND b.device_hash=? AND NOT EXISTS (SELECT 1 FROM vip_phones p WHERE p.vip_id=v.id AND p.phone<>?) AND NOT EXISTS (SELECT 1 FROM vip_devices z WHERE z.device_hash=?) ON CONFLICT(vip_id) WHERE approved_at IS NULL DO UPDATE SET id=excluded.id,old_hash=excluded.old_hash,new_hash=excluded.new_hash,new_label=excluded.new_label,code_hash=excluded.code_hash,created=excluded.created,expires=excluded.expires WHERE vip_recovery.created<=?").bind(id,dh,label,ch,now,expires,v.id,ch,now,v.device_hash,phone,dh,now-30000).run();
 const row=await env.DB.prepare("SELECT id,new_hash,old_hash,code_hash,expires FROM vip_recovery WHERE vip_id=? AND approved_at IS NULL").bind(v.id).first();
 if(!row||row.new_hash!==dh||row.old_hash!==v.device_hash||row.code_hash!==ch||row.expires<=now)return fail("Yêu cầu đã thay đổi. Thử lại.",409);
 return reply({link:RECOVERY_PREFIX+row.id,deviceRef:dh.slice(0,12).toUpperCase(),expires:row.expires});
}
async function inspectRecovery(env,x){
 const id=recoveryId(x.link);if(!id)return fail("Link khôi phục không hợp lệ.");
 const r=await env.DB.prepare("SELECT r.id,r.vip_id,v.name,p.phone,substr(r.old_hash,1,12) AS old_ref,substr(r.new_hash,1,12) AS new_ref,r.new_label,r.created,r.expires,r.approved_at FROM vip_recovery r JOIN vip_codes v ON v.id=r.vip_id LEFT JOIN vip_phones p ON p.vip_id=v.id WHERE r.id=?").bind(id).first();
 if(!r)return fail("Không tìm thấy yêu cầu.",404);
 if(r.approved_at!==null||r.expires<=Date.now())return fail("Yêu cầu đã duyệt hoặc hết hạn.",409);
 return reply({request:r});
}
async function approveRecovery(env,x){
 const id=recoveryId(x.link);if(!id||x.confirm!=="TRANSFER_DEVICE")return fail("Cần xác nhận chuyển máy.");
 const now=Date.now();let result;
 try{result=await env.DB.prepare("UPDATE vip_recovery SET approved_at=? WHERE id=? AND approved_at IS NULL AND expires>?").bind(now,id,now).run()}catch{return fail("Không thể chuyển: mã, máy cũ hoặc máy mới đã thay đổi. Yêu cầu học sinh tạo link mới.",409)}
 if(result.meta?.changes!==1)return fail("Yêu cầu đã duyệt hoặc hết hạn.",409);
 return reply({ok:true});
}


const RESET_PREFIX="https://lop-hocthayminh-vip.lienminh102.workers.dev/admin#reset=";
async function initReset(env){await env.DB.batch([env.DB.prepare("CREATE TABLE IF NOT EXISTS vip_reset_requests (id TEXT PRIMARY KEY, device_hash TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, device_label TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, approved_at INTEGER, vip_id TEXT, old_hash TEXT)"),env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS vip_reset_pending ON vip_reset_requests(device_hash) WHERE approved_at IS NULL")])}
function resetId(x){if(typeof x!=="string")return "";let s=x.trim();if(s.startsWith(RESET_PREFIX))s=s.slice(RESET_PREFIX.length);return isHex(s,48)?s:""}
async function requestReset(req,env,x){
 const d=device(req),name=typeof x.name==="string"?x.name.trim():"",phone=normalizePhone(x.phone);
 if(!d||!name||name.length>100||!phone)return fail("Nhập họ tên và SĐT đã đăng ký.",400);
 const dh=await digest(d),now=Date.now(),id=random(),expires=now+86400000,label=(req.headers.get("User-Agent")||"").slice(0,250);
 // No lookup of VIP accounts here: no phone enumeration or automatic authorization.
 try{
 const old=await env.DB.prepare("SELECT id,name,phone,created,expires FROM vip_reset_requests WHERE device_hash=? AND approved_at IS NULL").bind(dh).first();
 if(old&&old.expires>now&&old.phone===phone&&old.name===name)return reply({link:RESET_PREFIX+old.id,deviceRef:dh.slice(0,12).toUpperCase(),expires:old.expires});
 if(old&&now-old.created<30000)return fail("Chờ 30 giây trước khi đổi thông tin yêu cầu.",429);
 await env.DB.prepare("INSERT INTO vip_reset_requests(id,device_hash,name,phone,device_label,created,expires) VALUES(?,?,?,?,?,?,?) ON CONFLICT(device_hash) WHERE approved_at IS NULL DO UPDATE SET id=excluded.id,name=excluded.name,phone=excluded.phone,device_label=excluded.device_label,created=excluded.created,expires=excluded.expires WHERE vip_reset_requests.created<=?").bind(id,dh,name,phone,label,now,expires,now-30000).run();
 const r=await env.DB.prepare("SELECT id,name,phone,expires FROM vip_reset_requests WHERE device_hash=? AND approved_at IS NULL").bind(dh).first();
 if(!r||r.phone!==phone||r.name!==name||r.expires<=now)return fail("Yêu cầu thay đổi. Thử lại.",409);
 return reply({link:RESET_PREFIX+r.id,deviceRef:dh.slice(0,12).toUpperCase(),expires:r.expires});
 }catch{return fail("Chức năng khôi phục chưa khởi tạo. Thầy cần đăng nhập ADMIN và nhấn Khởi tạo khôi phục.",503)}
}
async function resetRecord(env,id){
 return env.DB.prepare("SELECT r.id,r.name AS request_name,r.phone,r.device_hash,r.device_label,r.expires AS request_expires,r.approved_at,v.id AS vip_id,v.name,v.expires,v.revoked,v.code_hash,b.device_hash AS old_hash FROM vip_reset_requests r LEFT JOIN vip_phones p ON p.phone=r.phone LEFT JOIN vip_codes v ON v.id=p.vip_id LEFT JOIN vip_devices b ON b.vip_id=v.id WHERE r.id=?").bind(id).first()
}
async function inspectReset(env,x){
 const id=resetId(x.link);if(!id)return fail("Link không hợp lệ.");
 const r=await resetRecord(env,id);if(!r||r.approved_at!==null||r.request_expires<=Date.now())return fail("Yêu cầu không còn hiệu lực.",409);
 if(!r.vip_id)return fail("Không tìm thấy hồ sơ theo SĐT. Kiểm tra danh sách VIP và cập nhật SĐT nếu cần.",404);
 if(r.revoked||r.expires<=Date.now())return fail("VIP bị khóa hoặc hết hạn. Kiểm tra hồ sơ trước.",409);
 return reply({request:{id:r.id,vip_id:r.vip_id,name:r.name,request_name:r.request_name,phone:r.phone,old_ref:r.old_hash?.slice(0,12)||"",new_ref:r.device_hash.slice(0,12),new_label:r.device_label,expires:r.expires}})
}
async function approveReset(env,x){
 const id=resetId(x.link),now=Date.now();if(!id||x.confirm!=="VERIFIED_PHONE_RESET")return fail("Cần xác minh học sinh trước.");
 const r=await resetRecord(env,id);
 if(!r||r.approved_at!==null||r.request_expires<=now||!r.vip_id||r.revoked||r.expires<=now||r.vip_id!==x.vipId||(r.old_hash?.slice(0,12)||"")!==x.oldRef||r.device_hash.slice(0,12)!==x.newRef)return fail("Hồ sơ đã thay đổi. Kiểm tra lại link.",409);
 const used=await env.DB.prepare("SELECT vip_id FROM vip_devices WHERE device_hash=?").bind(r.device_hash).first();
 if(used&&used.vip_id!==r.vip_id)return fail("Máy mới đã thuộc một tài khoản khác.",409);
 const code=random(),ch=await digest(code),v=r.vip_id;
 // D1 batch is transactional; subsequent writes are guarded by the newly generated hash.
 try{
 const result=await env.DB.batch([
 env.DB.prepare("UPDATE vip_codes SET code_hash=? WHERE id=? AND code_hash=? AND revoked=0 AND expires>? AND EXISTS (SELECT 1 FROM vip_reset_requests q JOIN vip_phones p ON p.phone=q.phone WHERE q.id=? AND q.approved_at IS NULL AND q.expires>? AND q.device_hash=? AND p.vip_id=vip_codes.id) AND COALESCE((SELECT device_hash FROM vip_devices WHERE vip_id=vip_codes.id),'')=?").bind(ch,v,r.code_hash,now,id,now,r.device_hash,r.old_hash||""),
 env.DB.prepare("INSERT INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT id,?,?,?,? FROM vip_codes WHERE id=? AND code_hash=? ON CONFLICT(vip_id) DO UPDATE SET device_hash=excluded.device_hash,device_label=excluded.device_label,bound_at=excluded.bound_at,last_seen=excluded.last_seen").bind(r.device_hash,r.device_label,now,now,v,ch),
 env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=? AND EXISTS (SELECT 1 FROM vip_codes WHERE id=? AND code_hash=?)").bind(v,v,ch),
 env.DB.prepare("DELETE FROM sessions WHERE vip_id=? AND EXISTS (SELECT 1 FROM vip_codes WHERE id=? AND code_hash=?)").bind(v,v,ch),
 env.DB.prepare("UPDATE vip_reset_requests SET approved_at=?,vip_id=?,old_hash=? WHERE id=? AND approved_at IS NULL AND EXISTS (SELECT 1 FROM vip_codes WHERE id=? AND code_hash=?)").bind(now,v,r.old_hash||null,id,v,ch)
 ]);
 if(result[0].meta?.changes!==1||result[4].meta?.changes!==1)return fail("Yêu cầu không còn hợp lệ. Kiểm tra lại.",409);
 }catch{return fail("Không thể đổi máy. Dữ liệu đã thay đổi hoặc máy mới trùng.",409)}
 return reply({id:v,name:r.name,phone:r.phone,code,expires:r.expires,deviceRef:r.device_hash.slice(0,12).toUpperCase()})
}

const backupSelect="SELECT v.id,v.code_hash,v.name,v.created,v.expires,v.revoked,b.device_hash,b.device_label,b.bound_at,b.last_seen,p.phone FROM vip_codes v LEFT JOIN vip_devices b ON b.vip_id=v.id LEFT JOIN vip_phones p ON p.vip_id=v.id ORDER BY v.id LIMIT 1001";
const listSelect="SELECT v.id,v.name,v.expires,v.revoked,substr(b.device_hash,1,12) AS device_ref,b.device_label,b.bound_at,b.last_seen,p.phone,EXISTS(SELECT 1 FROM vip_device_sessions s WHERE s.vip_id=v.id AND s.device_hash=b.device_hash AND s.expires>CAST(strftime('%s','now') AS INTEGER)*1000 AND v.revoked=0 AND v.expires>CAST(strftime('%s','now') AS INTEGER)*1000) AS session_active FROM vip_codes v LEFT JOIN vip_devices b ON v.id=b.vip_id LEFT JOIN vip_phones p ON p.vip_id=v.id ORDER BY v.created DESC LIMIT 1001";
function normalizeBackup(x){
 if(!x||!["lhm-vip-backup-v1","lhm-vip-backup-v2"].includes(x.format)||!Array.isArray(x.codes)||x.codes.length>1000)throw Error("JSON sai định dạng hoặc quá 1000 mã.");
 const ids=new Set(),hashes=new Set(),devices=new Set(),phones=new Set(),ts=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
 return x.codes.map(v=>{
  if(!v||!isHex(v.id,48)||!isHex(v.code_hash,64)||typeof v.name!=="string"||!v.name.trim()||v.name.length>100||!ts(v.created)||!ts(v.expires)||v.expires<v.created||![0,1].includes(v.revoked))throw Error("Bản ghi VIP không hợp lệ.");
  if(ids.has(v.id)||hashes.has(v.code_hash))throw Error("Trùng ID hoặc mã đăng nhập trong JSON.");
  ids.add(v.id);hashes.add(v.code_hash);
  const row={id:v.id,code_hash:v.code_hash,name:v.name,created:v.created,expires:v.expires,revoked:v.revoked,device_hash:null,device_label:null,bound_at:null,last_seen:null};
  if(v.device_hash!==null&&v.device_hash!==undefined){
   if(!isHex(v.device_hash,64)||devices.has(v.device_hash)||!ts(v.bound_at)||!ts(v.last_seen)||v.last_seen<v.bound_at||typeof v.device_label!=="string"||v.device_label.length>250)throw Error("Thiết bị trùng hoặc không hợp lệ.");
   devices.add(v.device_hash);Object.assign(row,{device_hash:v.device_hash,device_label:v.device_label,bound_at:v.bound_at,last_seen:v.last_seen});
  }
  row.phone=null;if(v.phone!==null&&v.phone!==undefined&&v.phone!==""){const p=normalizePhone(v.phone);if(!p||phones.has(p))throw Error("Số điện thoại sai hoặc trùng.");phones.add(p);row.phone=p;}
  return row;
 });
}
async function restoreBackup(env,x){
 let incoming;try{incoming=normalizeBackup(x.backup)}catch(e){return fail(e.message)}
 const {results:current}=await env.DB.prepare(backupSelect).all();
 if(current.length>1000)return fail("Danh sách vượt giới hạn 1000; dùng sao lưu D1.",409);
 const ids=new Map(current.map(v=>[v.id,v])),hashes=new Set(current.map(v=>v.code_hash)),devices=new Set(current.map(v=>v.device_hash).filter(Boolean)),phones=new Set(current.map(v=>v.phone).filter(Boolean));
 const added=[],conflicts=[];let skipped=0;
 for(const v of incoming){
  const old=ids.get(v.id);
  if(old){if(["code_hash","device_hash","name","expires","revoked","phone"].every(k=>old[k]===v[k]))skipped++;else conflicts.push({id:v.id,name:v.name,reason:"Đã có dữ liệu khác; không ghi đè."});continue}
  if(hashes.has(v.code_hash)||v.device_hash&&devices.has(v.device_hash)||v.phone&&phones.has(v.phone)){conflicts.push({id:v.id,name:v.name,reason:"Mã, số điện thoại hoặc thiết bị đã thuộc tài khoản khác."});continue}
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
   env.DB.prepare("INSERT INTO vip_devices(vip_id,device_hash,device_label,bound_at,last_seen) SELECT json_extract(value,'$.id'),json_extract(value,'$.device_hash'),json_extract(value,'$.device_label'),json_extract(value,'$.bound_at'),json_extract(value,'$.last_seen') FROM json_each(?) WHERE json_extract(value,'$.device_hash') IS NOT NULL").bind(j),
   env.DB.prepare("INSERT INTO vip_phones(vip_id,phone) SELECT json_extract(value,'$.id'),json_extract(value,'$.phone') FROM json_each(?) WHERE json_extract(value,'$.phone') IS NOT NULL").bind(j)
  ]);
 }
 return reply({added:added.length,skipped});
}

const dashboard="<!doctype html><html lang=\"vi\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>ADMIN VIP · Lớp Học Thầy Minh</title><style>*{box-sizing:border-box}body{max-width:1100px;margin:20px auto;padding:14px;font:15px/1.5 system-ui;color:#17324d;background:#f2f6fb}h1{font-size:24px}h2{font-size:19px;margin-top:0}section{background:#fff;padding:18px;border:1px solid #d6e1ec;border-radius:12px;margin:12px 0}input,button,textarea{font:inherit;padding:9px;border:1px solid #b6c8da;border-radius:7px}input,textarea{width:100%;margin:4px 0 10px}button{background:#175c9f;color:white;cursor:pointer;margin:3px}button:disabled{opacity:.5}pre{white-space:pre-wrap;overflow-wrap:anywhere}label{display:block}small{color:#64748b}.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.card{padding:12px;border:1px solid #dae5ef;border-radius:8px;margin:8px 0}.muted{color:#64748b;font-size:13px}.danger{background:#a12626}#code{user-select:all}#status{white-space:pre-wrap;color:#164c7e}</style><h1>Lớp Học Thầy Minh · ADMIN VIP</h1><section><label>Khóa ADMIN<input type=\"password\" id=\"secret\" autocomplete=\"off\"></label><div class=\"row\"><button id=\"login\">Đăng nhập / làm mới</button><button id=\"logout\" hidden>Đăng xuất</button></div><p id=\"status\" role=\"status\"></p></section><main id=\"manage\" hidden><section><h2>Duyệt đăng ký VIP qua Zalo</h2><label>Dán link học sinh gửi<input id=\"requestLink\" placeholder=\"https://.../admin#request=...\" autocomplete=\"off\"></label><button id=\"inspectRequest\">Đọc link đăng ký</button><pre id=\"requestInfo\" role=\"status\"></pre><label>Số ngày VIP<input id=\"requestDays\" type=\"number\" min=\"1\" max=\"366\" value=\"30\"></label><button id=\"approveRequest\" disabled>Duyệt & cấp CODE đúng máy</button><p class=\"muted\">Chỉ duyệt sau khi thầy xác nhận thông tin và thanh toán nếu có. Không cấp trùng số điện thoại hoặc máy.</p></section><section><h2>Khôi phục VIP mất CODE</h2><button id=\"resetInit\">Khởi tạo khôi phục (chỉ lần đầu)</button><label>Link học sinh gửi<input id=\"resetLink\" placeholder=\"https://.../admin#reset=...\" autocomplete=\"off\"></label><button id=\"resetInspect\">Kiểm tra hồ sơ</button><pre id=\"resetInfo\" role=\"status\"></pre><p class=\"muted\">SĐT và tên không phải chứng minh danh tính. Thầy phải xác minh qua số điện thoại đã lưu hoặc gặp trực tiếp học sinh. Duyệt sẽ vô hiệu CODE và phiên cũ, giữ thời hạn, cấp CODE mới.</p><button id=\"resetApprove\" class=\"danger\" disabled>Xác minh xong · Cấp CODE mới đúng máy</button><button id=\"resetHistory\">Lịch sử khôi phục CODE</button><pre id=\"resetHistoryOut\"></pre></section><section><h2>Khôi phục / chuyển trình duyệt VIP (có CODE cũ)</h2><label>Dán link khôi phục học sinh gửi<input id=\"recoverLink\" autocomplete=\"off\" placeholder=\"https://.../admin#recover=...\"></label><button id=\"recoverInspect\">Kiểm tra máy cũ và máy mới</button><pre id=\"recoverInfo\" role=\"status\"></pre><button id=\"recoverApprove\" class=\"danger\" disabled>Duyệt chuyển sang máy mới</button><p class=\"muted\">Chỉ duyệt sau khi xác minh đúng học sinh. Máy cũ mất quyền ngay; CODE và thời hạn giữ nguyên. Không duyệt nếu học sinh chia sẻ tài khoản.</p><button id=\"recoverHistory\">Xem lịch sử chuyển máy</button><button id=\"recoverExport\">Tải lịch sử JSON (200 lượt gần nhất)</button><pre id=\"recoverHistoryOut\"></pre></section><section><h2>Cấp mã VIP thủ công</h2><label>Tên học viên<input id=\"name\" maxlength=\"100\"></label><label>Số điện thoại<input id=\"phone\" type=\"tel\" maxlength=\"24\" placeholder=\"09xxxxxxxx\"></label><label>Số ngày hiệu lực<input id=\"days\" type=\"number\" min=\"1\" max=\"366\" value=\"30\"></label><button id=\"create\">Tạo mã</button><pre id=\"code\"></pre><button id=\"saveCode\" hidden>Lưu mã vừa cấp (.json)</button><button id=\"copyIssued\" hidden>Sao chép CODE gửi học sinh</button><p class=\"muted\">Mã gốc chỉ hiện khi tạo hoặc cấp lại. Hãy lưu riêng, không công khai. Một hồ sơ trình duyệt chỉ gắn một mã VIP.</p></section><section><h2>Danh sách VIP và thiết bị</h2><input id=\"search\" placeholder=\"Tìm tên, số điện thoại hoặc mã máy\"><div id=\"list\"></div></section><section><h2>Sao lưu & khôi phục JSON</h2><div class=\"row\"><button id=\"export\">Tải JSON sao lưu</button><button id=\"view\">Xem JSON</button></div><p class=\"muted\">Bản sao lưu chứa số điện thoại, hash mã đăng nhập và liên kết thiết bị, không chứa phiên đăng nhập hay mã gốc. Lưu ở nơi riêng tư. Khôi phục chỉ bổ sung hồ sơ thiếu, không ghi đè dữ liệu đang có.</p><label>Chọn JSON<input type=\"file\" id=\"file\" accept=\".json,application/json\"></label><textarea id=\"backup\" rows=\"8\" placeholder=\"Dán JSON sao lưu tại đây\"></textarea><button id=\"preview\">Kiểm tra trước khi khôi phục</button><button id=\"restore\" disabled>Khôi phục hồ sơ thiếu</button><pre id=\"backupStatus\" role=\"status\"></pre></section><section><h2>Nạp lời giải riêng tư</h2><textarea id=\"records\" rows=\"5\" placeholder='[{\"id\":\"ma-cau\",\"answer\":\"A\",\"solution\":\"...\"}]'></textarea><button id=\"import\">Nạp tối đa 50 câu</button></section></main><script>\nlet secret=\"\",codes=[],lastCode=null,checked=null,busy=false,inspectedLink=\"\";const $=id=>document.getElementById(id);\nasync function api(path,body){const r=await fetch(path,{method:body===undefined?\"GET\":\"POST\",cache:\"no-store\",headers:{Authorization:\"Bearer \"+secret,\"Content-Type\":\"application/json\"},...(body===undefined?{}:{body:JSON.stringify(body)})});const x=await r.json();if(!r.ok)throw Error(x.error+(x.conflicts?\"\\n\"+x.conflicts.map(v=>v.name+\": \"+v.reason).join(\"\\n\"):\"\"));return x}\nfunction status(s){$(\"status\").textContent=s}\nfunction download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:\"application/json\"}));const a=document.createElement(\"a\");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}\nfunction btn(parent,label,fn,cls){const b=document.createElement(\"button\");b.textContent=label;if(cls)b.className=cls;b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await fn()}catch(e){status(e.message)}finally{busy=false;b.disabled=false}};parent.append(b);return b}\nfunction showCode(x,name){lastCode={format:\"lhm-vip-issued-code-v1\",name,phone:x.phone||null,id:x.id,code:x.code,expires:x.expires}; $(\"code\").textContent=(x.phone?\"SĐT: \"+x.phone+String.fromCharCode(10):\"\")+\"Mã VIP: \"+x.code;$(\"saveCode\").hidden=false;$(\"copyIssued\").hidden=false}\nfunction render(){const q=$(\"search\").value.toLowerCase();$(\"list\").replaceChildren();for(const x of codes.filter(x=>(x.name+\" \"+(x.phone||\"\")+\" \"+(x.device_ref||\"\")).toLowerCase().includes(q))){\n const card=document.createElement(\"div\");card.className=\"card\";const title=document.createElement(\"strong\");title.textContent=x.name+\" · \"+(x.phone||\"Chưa có SĐT\")+\" · \"+(x.revoked?\"Đã khóa\":x.expires<=Date.now()?\"Hết hạn\":\"Hoạt động\");card.append(title);\n const info=document.createElement(\"p\");info.className=\"muted\";info.textContent=(x.session_active?\"Có phiên còn hiệu lực · \":\"Không có phiên còn hiệu lực · \")+\"Hết hạn: \"+new Date(x.expires).toLocaleString(\"vi-VN\")+\" · \"+(x.device_ref?\"Mã máy \"+x.device_ref.toUpperCase()+\" · Kích hoạt \"+new Date(x.bound_at).toLocaleString(\"vi-VN\")+\" · Gần nhất \"+new Date(x.last_seen).toLocaleString(\"vi-VN\")+\" · \"+x.device_label:\"Chưa kích hoạt\");card.append(info);\n btn(card,\"Cấp / đặt lại PIN\",async()=>{if(!confirm(\"Cấp PIN 6 số mới cho \"+x.name+\"? Phiên cũ sẽ hết hiệu lực.\"))return;const r=await api(\"/api/admin/pin-issue\",{id:x.id});$(\"code\").textContent=\"SĐT: \"+r.phone+\" · PIN: \"+r.pin;$(\"saveCode\").hidden=true;$(\"copyIssued\").hidden=true;lastCode=null;$(\"code\").scrollIntoView({block:\"center\"});await list()});\n btn(card,\"Sửa SĐT\",async()=>{const phone=prompt(\"Số điện thoại học viên\",x.phone||\"\");if(phone===null)return;if(!confirm(\"Lưu số điện thoại mới, giữ nguyên máy và yêu cầu đăng nhập lại?\"))return;await api(\"/api/admin/phone\",{id:x.id,phone});await list()});\n btn(card,\"Sửa tên / hạn\",async()=>{const name=prompt(\"Tên học viên\",x.name);if(name===null)return;const days=prompt(\"Số ngày hiệu lực tính từ hôm nay; để trống giữ nguyên\", \"\");if(days===null)return;await api(\"/api/admin/edit\",{id:x.id,name,expires:days.trim()===\"\"?x.expires:Date.now()+Number(days)*86400000});await list()});\n btn(card,x.revoked?\"Mở khóa\":\"Khóa\",async()=>{if(!confirm(\"Thay đổi trạng thái VIP của \"+x.name+\"?\"))return;await api(\"/api/admin/revoke\",{id:x.id,revoked:!x.revoked});await list()});\n btn(card,\"Cấp lại mã\",async()=>{if(!confirm(\"Cấp mã mới cho \"+x.name+\"? Mã cũ và phiên cũ mất hiệu lực, thiết bị giữ nguyên.\"))return;showCode({...await api(\"/api/admin/rotate\",{id:x.id}),phone:x.phone},x.name);$(\"code\").scrollIntoView({block:\"center\"});await list()},\"danger\");\n $(\"list\").append(card)}}\nasync function list(){const r=await api(\"/api/admin/list\");codes=r.codes;render();status(\"Đã xác thực ADMIN · \"+codes.length+\" hồ sơ\")}\n$(\"login\").onclick=async()=>{secret=$(\"secret\").value||secret;try{await list();$(\"manage\").hidden=false;$(\"logout\").hidden=false;$(\"secret\").value=\"\"}catch(e){secret=\"\";$(\"manage\").hidden=true;status(e.message)}};\n$(\"logout\").onclick=()=>{secret=\"\";codes=[];lastCode=null;checked=null;inspectedRecovery=\"\";recoveryHistory=[];resetChecked=null;$(\"resetLink\").value=\"\";$(\"resetInfo\").textContent=\"\";$(\"resetHistoryOut\").textContent=\"\";$(\"resetApprove\").disabled=true;$(\"recoverLink\").value=\"\";$(\"recoverInfo\").textContent=\"\";$(\"recoverHistoryOut\").textContent=\"\";$(\"recoverApprove\").disabled=true;$(\"backup\").value=\"\";$(\"code\").textContent=\"\";$(\"saveCode\").hidden=true;$(\"copyIssued\").hidden=true;$(\"restore\").disabled=true;$(\"manage\").hidden=true;$(\"logout\").hidden=true;$(\"list\").replaceChildren();status(\"Đã đăng xuất\")};\n\nconst initialRequest=new URLSearchParams(location.hash.slice(1)).get(\"request\");if(initialRequest&&/^[a-f0-9]{48}$/.test(initialRequest))$(\"requestLink\").value=location.origin+\"/admin#request=\"+initialRequest;\nfunction invalidateRequest(){inspectedLink=\"\";$(\"approveRequest\").disabled=true;$(\"requestInfo\").textContent=\"\"}\n$(\"requestLink\").oninput=invalidateRequest;\n$(\"inspectRequest\").onclick=async()=>{invalidateRequest();try{const link=$(\"requestLink\").value.trim(),r=(await api(\"/api/admin/request\",{link})).request;if(link!==$(\"requestLink\").value.trim())return;inspectedLink=link;$(\"requestInfo\").textContent=[r.name,\"SĐT: \"+r.phone,\"Mã máy: \"+r.device_ref.toUpperCase(),r.device_label,\"Link hết hạn: \"+new Date(r.expires).toLocaleString(\"vi-VN\")].join(String.fromCharCode(10));$(\"approveRequest\").disabled=false}catch(e){$(\"requestInfo\").textContent=e.message}};\n$(\"approveRequest\").onclick=async()=>{const link=$(\"requestLink\").value.trim();if(!inspectedLink||link!==inspectedLink||busy||!confirm(\"Duyệt VIP cho đúng máy trong yêu cầu này?\"))return;busy=true;$(\"approveRequest\").disabled=true;try{const r=await api(\"/api/admin/approve\",{link,days:Number($(\"requestDays\").value)});showCode(r,r.name);$(\"requestInfo\").textContent=\"Đã duyệt · Mã máy \"+r.deviceRef+\" · Sao chép CODE ở mục bên dưới.\";$(\"code\").scrollIntoView({block:\"center\"});inspectedLink=\"\";await list()}catch(e){$(\"requestInfo\").textContent=e.message;inspectedLink=\"\"}finally{busy=false}};\n$(\"copyIssued\").onclick=async()=>{if(!lastCode)return;const msg=[\"Lớp Học Thầy Minh – VIP\",lastCode.name,\"SĐT: \"+(lastCode.phone||\"\"),\"CODE: \"+lastCode.code,\"Mở https://pythonminh.github.io/luyen-de-vat-ly/exam-v59.html bằng đúng trình duyệt đã đăng ký. Nhập SĐT và CODE. Lưu tin nhắn này; không xóa dữ liệu trình duyệt.\"].join(String.fromCharCode(10));try{await navigator.clipboard.writeText(msg);status(\"Đã sao chép thông tin VIP. Dán vào Zalo gửi học sinh.\")}catch{status(\"Không sao chép tự động được. Chọn và sao chép CODE trong khung.\")}};\n\nlet inspectedRecovery=\"\",recoveryHistory=[];\nconst initialRecovery=new URLSearchParams(location.hash.slice(1)).get(\"recover\");\nif(initialRecovery&&/^[a-f0-9]{48}$/.test(initialRecovery))$(\"recoverLink\").value=location.origin+\"/admin#recover=\"+initialRecovery;\nfunction clearRecoveryInspection(){inspectedRecovery=\"\";$(\"recoverApprove\").disabled=true;$(\"recoverInfo\").textContent=\"\"}\n$(\"recoverLink\").oninput=clearRecoveryInspection;\n$(\"recoverInspect\").onclick=async()=>{clearRecoveryInspection();try{const link=$(\"recoverLink\").value.trim(),r=(await api(\"/api/admin/recover-inspect\",{link})).request;if(link!==$(\"recoverLink\").value.trim())return;inspectedRecovery=link;$(\"recoverInfo\").textContent=[r.name,\"SĐT: \"+(r.phone||\"Chưa có SĐT\"),\"Máy cũ: \"+r.old_ref.toUpperCase(),\"Máy mới: \"+r.new_ref.toUpperCase(),r.new_label,\"Hết hạn: \"+new Date(r.expires).toLocaleString(\"vi-VN\")].join(String.fromCharCode(10));$(\"recoverApprove\").disabled=false}catch(e){$(\"recoverInfo\").textContent=e.message}};\n$(\"recoverApprove\").onclick=async()=>{const link=$(\"recoverLink\").value.trim();if(!inspectedRecovery||link!==inspectedRecovery||busy||!confirm(\"Đã xác minh đúng học sinh? Chuyển máy sẽ vô hiệu hóa mọi phiên trên máy cũ.\"))return;busy=true;$(\"recoverApprove\").disabled=true;try{await api(\"/api/admin/recover-approve\",{link,confirm:\"TRANSFER_DEVICE\"});inspectedRecovery=\"\";$(\"recoverInfo\").textContent=\"Đã chuyển máy. Học sinh đăng nhập bằng CODE hiện tại trên máy mới.\";await list()}catch(e){$(\"recoverInfo\").textContent=e.message;inspectedRecovery=\"\"}finally{busy=false}};\nasync function loadRecoveryHistory(){recoveryHistory=(await api(\"/api/admin/recovery-history\")).history;$(\"recoverHistoryOut\").textContent=recoveryHistory.length?recoveryHistory.map(r=>r.name+\" · \"+(r.phone||\"\")+\" · \"+r.old_ref.toUpperCase()+\" → \"+r.new_ref.toUpperCase()+\" · \"+new Date(r.approved_at).toLocaleString(\"vi-VN\")).join(String.fromCharCode(10)):\"Chưa có lượt chuyển máy.\"}\n$(\"recoverHistory\").onclick=async()=>{try{await loadRecoveryHistory()}catch(e){status(e.message)}};\n$(\"recoverExport\").onclick=async()=>{try{await loadRecoveryHistory();download({format:\"lhm-vip-recovery-history-v1\",history:recoveryHistory},\"vip-recovery-history.json\")}catch(e){status(e.message)}};\n\nlet resetChecked=null;\nconst initialReset=new URLSearchParams(location.hash.slice(1)).get(\"reset\");\nif(initialReset&&/^[a-f0-9]{48}$/.test(initialReset))$(\"resetLink\").value=location.origin+\"/admin#reset=\"+initialReset;\n$(\"resetInit\").onclick=async()=>{try{await api(\"/api/admin/reset-init\",{});$(\"resetInfo\").textContent=\"Đã khởi tạo. Có thể tạo link không cần CODE.\"}catch(e){$(\"resetInfo\").textContent=e.message}};\n$(\"resetLink\").oninput=()=>{resetChecked=null;$(\"resetApprove\").disabled=true;$(\"resetInfo\").textContent=\"\"};\n$(\"resetInspect\").onclick=async()=>{resetChecked=null;$(\"resetApprove\").disabled=true;try{const link=$(\"resetLink\").value.trim(),r=(await api(\"/api/admin/reset-inspect\",{link})).request;if(link!==$(\"resetLink\").value.trim())return;resetChecked={link,r};$(\"resetInfo\").textContent=[r.name,\"Tên người yêu cầu: \"+r.request_name,\"SĐT: \"+r.phone,\"Máy cũ: \"+(r.old_ref||\"Chưa gắn\").toUpperCase(),\"Máy mới: \"+r.new_ref.toUpperCase(),r.new_label,\"Hạn VIP: \"+new Date(r.expires).toLocaleString(\"vi-VN\")].join(String.fromCharCode(10));$(\"resetApprove\").disabled=false}catch(e){$(\"resetInfo\").textContent=e.message}};\n$(\"resetApprove\").onclick=async()=>{if(!resetChecked||busy||resetChecked.link!==$(\"resetLink\").value.trim()||!confirm(\"Đã xác minh trực tiếp đúng chủ tài khoản qua thông tin liên hệ đã lưu? CODE cũ sẽ mất hiệu lực.\"))return;busy=true;$(\"resetApprove\").disabled=true;try{const {link,r}=resetChecked;const v=await api(\"/api/admin/reset-approve\",{link,confirm:\"VERIFIED_PHONE_RESET\",vipId:r.vip_id,oldRef:r.old_ref,newRef:r.new_ref});showCode(v,v.name);$(\"resetInfo\").textContent=\"Đã khôi phục. Sao chép CODE mới ở mục cấp mã bên dưới.\";$(\"code\").scrollIntoView({block:\"center\"});resetChecked=null;await list()}catch(e){$(\"resetInfo\").textContent=e.message;resetChecked=null}finally{busy=false}};\n$(\"resetHistory\").onclick=async()=>{try{const r=await api(\"/api/admin/reset-history\");$(\"resetHistoryOut\").textContent=r.history.map(v=>v.name+\" · \"+v.phone+\" · \"+(v.old_ref||\"Chưa gắn\")+\" → \"+v.new_ref+\" · \"+new Date(v.approved_at).toLocaleString(\"vi-VN\")).join(String.fromCharCode(10))||\"Chưa có lịch sử.\"}catch(e){$(\"resetHistoryOut\").textContent=e.message}};\n$(\"search\").oninput=render;$(\"create\").onclick=async()=>{try{showCode(await api(\"/api/admin/create\",{name:$(\"name\").value,phone:$(\"phone\").value,days:Number($(\"days\").value)}),$(\"name\").value);await list()}catch(e){status(e.message)}};\n$(\"saveCode\").onclick=()=>{if(lastCode)download(lastCode,\"vip-issued-\"+lastCode.id.slice(0,12)+\".json\")};\n$(\"export\").onclick=async()=>{try{download(await api(\"/api/admin/export\"),\"vip-backup-\"+new Date().toISOString().slice(0,10)+\".json\")}catch(e){status(e.message)}};\nfunction invalid(){checked=null;$(\"restore\").disabled=true}\n$(\"view\").onclick=async()=>{try{$(\"backup\").value=JSON.stringify(await api(\"/api/admin/export\"),null,2);invalid()}catch(e){status(e.message)}};\n$(\"backup\").oninput=invalid;$(\"file\").onchange=async()=>{invalid();const f=$(\"file\").files[0];if(!f)return;if(f.size>1000000){status(\"File quá lớn\");return}$(\"backup\").value=await f.text()};\n$(\"preview\").onclick=async()=>{invalid();try{const raw=$(\"backup\").value,r=await api(\"/api/admin/restore\",{backup:JSON.parse(raw),preview:true});checked=raw;$(\"backupStatus\").textContent=\"Có thể thêm \"+r.added+\" hồ sơ; bỏ qua \"+r.skipped+\" hồ sơ giống hệt.\";$(\"restore\").disabled=r.added===0}catch(e){$(\"backupStatus\").textContent=e.message}};\n$(\"restore\").onclick=async()=>{if(checked!==$(\"backup\").value||!confirm(\"Khôi phục các hồ sơ thiếu? Không ghi đè hồ sơ hiện có.\"))return;$(\"restore\").disabled=true;try{const r=await api(\"/api/admin/restore\",{backup:JSON.parse(checked),confirm:\"RESTORE_MISSING_ONLY\"});$(\"backupStatus\").textContent=\"Đã thêm \"+r.added+\"; bỏ qua \"+r.skipped;await list()}catch(e){$(\"backupStatus\").textContent=e.message}finally{invalid()}};\n$(\"import\").onclick=async()=>{try{const r=await api(\"/api/admin/import\",{records:JSON.parse($(\"records\").value)});status(\"Đã lưu \"+r.count+\" câu.\")}catch(e){status(e.message)}};\n</script></html>";
export default {async fetch(req,env){
 const u=new URL(req.url),p=u.pathname;
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{...headers,"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, Content-Type, X-VIP-Device","Access-Control-Max-Age":"600"}});
 if(p==="/admin"&&req.method==="GET")return new Response(dashboard,{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"}});
 if(p==="/"&&req.method==="GET")return reply({service:"Lop Hoc Thay Minh VIP",ready:!!env.DB&&!!env.ADMIN_SECRET,deviceBindingVersion:1,jsonAdminVersion:2,phoneLoginVersion:1,registrationVersion:1,recoveryVersion:1,resetWithoutCodeVersion:1,pinLoginVersion:1});
 if(!env.DB||!env.ADMIN_SECRET||env.ADMIN_SECRET.length<24)return fail("Chưa cấu hình máy chủ VIP.",503);
 try{
  if(p.startsWith("/api/admin/")&&!await admin(req,env))return fail("Không có quyền ADMIN",403);
  if(p==="/api/admin/recovery-history"&&req.method==="GET"){const r=await env.DB.prepare("SELECT v.name,p.phone,substr(r.old_hash,1,12) AS old_ref,substr(r.new_hash,1,12) AS new_ref,r.approved_at FROM vip_recovery r JOIN vip_codes v ON v.id=r.vip_id LEFT JOIN vip_phones p ON p.vip_id=v.id WHERE r.approved_at IS NOT NULL ORDER BY r.approved_at DESC LIMIT 200").all();return reply({history:r.results})}
  if(p==="/api/admin/reset-history"&&req.method==="GET"){const r=await env.DB.prepare("SELECT name,phone,substr(old_hash,1,12) AS old_ref,substr(device_hash,1,12) AS new_ref,approved_at FROM vip_reset_requests WHERE approved_at IS NOT NULL ORDER BY approved_at DESC LIMIT 200").all();return reply({history:r.results})}
  if(p==="/api/admin/list"&&req.method==="GET"){const r=await env.DB.prepare(listSelect).all();if(r.results.length>1000)return fail("Quá 1000 hồ sơ; dùng D1 Console.",409);return reply({codes:r.results})}
  if(p==="/api/admin/export"&&req.method==="GET"){const r=await env.DB.prepare(backupSelect).all();if(r.results.length>1000)return fail("Quá 1000 hồ sơ; dùng D1 Console.",409);return reply({format:"lhm-vip-backup-v2",exportedAt:Date.now(),codes:r.results})}
  if(req.method==="GET"&&p==="/api/vip/status"){const v=await member(req,env);return v?reply({vip:true,name:v.name,expires:v.expires,deviceBound:true,deviceRef:v.device_ref,phone:v.phone||null}):fail("VIP chưa đăng nhập hoặc hết hạn",401)}
  if(req.method!=="POST")return fail("Không tìm thấy",404);
  const raw=await req.text();if(raw.length>1000000)return fail("Dữ liệu quá lớn",413);
  let x;try{x=JSON.parse(raw)}catch{return fail("Dữ liệu không hợp lệ")}
  if(!x||typeof x!=="object"||Array.isArray(x))return fail("Dữ liệu không hợp lệ");
  if(p==="/api/admin/reset-init"){await initReset(env);return reply({ok:true})}
  if(p==="/api/vip/reset-request")return await requestReset(req,env,x);
  if(p==="/api/admin/reset-inspect")return await inspectReset(env,x);
  if(p==="/api/admin/reset-approve")return await approveReset(env,x);
  if(p==="/api/vip/recover")return await requestRecovery(req,env,x);
  if(p==="/api/admin/recover-inspect")return await inspectRecovery(env,x);
  if(p==="/api/admin/recover-approve")return await approveRecovery(env,x);
  if(p==="/api/vip/register")return await registerRequest(req,env,x);
  if(p==="/api/admin/request")return await inspectRequest(env,x);
  if(p==="/api/admin/approve")return await approveRequest(env,x);
  if(p==="/api/admin/restore")return await restoreBackup(env,x);
  if(p==="/api/admin/phone"){const phone=normalizePhone(x.phone);if(!isHex(x.id,48)||!phone)return fail("Số điện thoại di động Việt Nam không hợp lệ.");const existing=await env.DB.prepare("SELECT id FROM vip_codes WHERE id=?").bind(x.id).first();if(!existing)return fail("Không tìm thấy hồ sơ",404);const used=await env.DB.prepare("SELECT vip_id FROM vip_phones WHERE phone=?").bind(phone).first();if(used&&used.vip_id!==x.id)return fail("Số điện thoại đã thuộc hồ sơ khác.",409);await env.DB.batch([env.DB.prepare("INSERT INTO vip_phones(vip_id,phone) VALUES(?,?) ON CONFLICT(vip_id) DO UPDATE SET phone=excluded.phone").bind(x.id,phone),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(x.id)]);return reply({ok:true,phone})}
  if(p==="/api/admin/edit"){const name=String(x.name||"").trim();if(!isHex(x.id,48)||!name||name.length>100||!Number.isSafeInteger(x.expires)||x.expires<0||x.expires>Date.now()+3660*86400000)return fail("Thông tin không hợp lệ");const r=await env.DB.prepare("UPDATE vip_codes SET name=?,expires=? WHERE id=? AND created<=?").bind(name,x.expires,x.id,x.expires).run();if(r.meta?.changes!==1)return fail("Không tìm thấy mã hoặc thời hạn sai",404);return reply({ok:true})}
  if(p==="/api/admin/rotate"){if(!isHex(x.id,48))return fail("ID không hợp lệ");const v=await env.DB.prepare("SELECT id,expires FROM vip_codes WHERE id=?").bind(x.id).first();if(!v)return fail("Không tìm thấy mã",404);const code=random();await env.DB.batch([env.DB.prepare("UPDATE vip_codes SET code_hash=? WHERE id=?").bind(await digest(code),v.id),env.DB.prepare("DELETE FROM sessions WHERE vip_id=?").bind(v.id),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(v.id)]);return reply({id:v.id,code,expires:v.expires})}
  if(p==="/api/admin/create"){const name=String(x.name||"").trim(),days=x.days,phone=normalizePhone(x.phone);if(!name||name.length>100||!Number.isInteger(days)||days<1||days>366||!phone)return fail("Tên, số điện thoại hoặc thời hạn không hợp lệ");if(await env.DB.prepare("SELECT vip_id FROM vip_phones WHERE phone=?").bind(phone).first())return fail("Số điện thoại đã có hồ sơ VIP.",409);const code=random(),id=random(),now=Date.now();await env.DB.batch([env.DB.prepare("INSERT INTO vip_codes(id,code_hash,name,created,expires,revoked) VALUES(?,?,?,?,?,0)").bind(id,await digest(code),name,now,now+days*86400000),env.DB.prepare("INSERT INTO vip_phones(vip_id,phone) VALUES(?,?)").bind(id,phone)]);return reply({id,code,phone,expires:now+days*86400000})}
  if(p==="/api/admin/revoke"){if(typeof x.revoked!=="boolean"||! /^[a-f0-9]{48}$/.test(x.id||""))return fail("Mã không hợp lệ");await env.DB.prepare("UPDATE vip_codes SET revoked=? WHERE id=?").bind(x.revoked?1:0,x.id).run();if(x.revoked)await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE vip_id=?").bind(x.id),env.DB.prepare("DELETE FROM vip_device_sessions WHERE vip_id=?").bind(x.id)]);return reply({ok:true})}
  if(p==="/api/admin/import"){if(!Array.isArray(x.records)||!x.records.length||x.records.length>50)return fail("Chọn 1–50 câu");const statements=[];for(const q of x.records){if(!q||typeof q.id!=="string"||! /^[A-Za-z0-9_:.~-]{1,200}$/.test(q.id)||typeof q.answer!=="string"||q.answer.length>2000||typeof q.solution!=="string"||q.solution.length>100000)return fail("Câu không hợp lệ");statements.push(env.DB.prepare("INSERT INTO reviews(id,answer,solution) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET answer=excluded.answer,solution=excluded.solution").bind(q.id,q.answer,q.solution))}await env.DB.batch(statements);return reply({count:statements.length})}
  if(p==="/api/admin/pin-issue"){await pinInit(env);return await issuePin(env,x)}
  if(p==="/api/vip/pin-login"){await pinInit(env);return await loginPin(req,env,x)}
  if(p==="/api/vip/login")return await loginDevice(req,env,x);
  if(p==="/api/vip/logout"){const token=bearer(req),d=device(req);if(isHex(token,48)&&d)await env.DB.prepare("DELETE FROM vip_device_sessions WHERE token_hash=? AND device_hash=?").bind(await digest(token),await digest(d)).run();return reply({ok:true})}
  if(p==="/api/vip/review"){if(!await member(req,env))return fail("Chỉ VIP được xem lời giải",403);if(typeof x.id!=="string"||x.id.length>200)return fail("Mã câu không hợp lệ");const q=await env.DB.prepare("SELECT answer,solution FROM reviews WHERE id=?").bind(x.id).first();return q?reply(q):fail("Chưa có lời giải riêng tư cho câu này",404)}
  return fail("Không tìm thấy",404)
 }catch{return fail("Lỗi máy chủ VIP. Kiểm tra cấu hình D1.",500)}
}};