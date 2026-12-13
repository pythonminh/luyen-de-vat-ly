/* Compact PIN UI; legacy fallback until the Worker has been deployed. */
(()=>{
 const $=id=>document.getElementById(id);
 const dialog=$("vipLinkDialog"),form=$("vipLinkForm"),code=$("vipCodeInput");
 if(!dialog||!form||!code)return;
 const previous=form.onsubmit;
 const phone=$("vipPhoneInput"),remember=$("vipRemember"),status=$("vipLinkStatus");
 const label=code.closest("label");
 const labelText=label?.firstChild;
 const legacyNodes=[$("vipRetrieveManager"),$("vipStoreManager")?.closest("label"),$("vipManagerStatus"),$("vipForget"),$("installVipApp"),$("installVipStatus"),$("vipMachineRef")];
 const toggle=document.createElement("button");toggle.type="button";toggle.textContent="Dùng CODE cũ (chuyển tiếp)";toggle.className="vipLegacyToggle";form.append(toggle);
 const notice=document.createElement("p");notice.className="muted";notice.textContent="Đăng nhập bằng số điện thoại và PIN do thầy cấp.";label.after(notice);
 const storageKey="lhm-vip-pin-session-v1";
 let legacy=false;
 function mode(old){legacy=old;code.value="";code.maxLength=old?48:6;code.inputMode=old?"text":"numeric";code.pattern=old?"[A-Fa-f0-9]{48}":"[0-9]{6}";code.placeholder=old?"CODE 48 ký tự":"PIN 6 số";if(labelText?.nodeType===3)labelText.textContent=old?"Mã VIP cũ":"Mã PIN";phone.required=!old;for(const n of legacyNodes)if(n)n.hidden=!old;notice.hidden=old;toggle.textContent=old?"Quay lại PIN 6 số":"Dùng CODE cũ (chuyển tiếp)";if(remember){const t=remember.parentElement;for(const n of t.childNodes)if(n.nodeType===3)n.textContent=old?" Ghi nhớ CODE trên máy này":" Duy trì đăng nhập 90 ngày";}}
 toggle.onclick=()=>mode(!legacy);
 const style=document.createElement("style");style.textContent="#vipLinkDialog [hidden]{display:none!important}#vipLinkDialog .vipLegacyToggle{font-size:12px;background:transparent;border:none;color:#52677d}#vipLinkDialog #vipIdentity{font-size:13px}";document.head.append(style);
 const originalOpen=openVip;openVip=function(){originalOpen();mode(false);remember.checked=true;if(!vipName)$("vipIdentity").textContent="Học viên VIP · Số điện thoại + PIN";};
 $("vipHome").onclick=openVip;$("vipSlide").onclick=openVip;
 const oldSync=syncVipUI;syncVipUI=function(){oldSync();if(!legacy&&!vipName)$("vipIdentity").textContent="Học viên VIP · Số điện thoại + PIN";};
 const originalClear=clearVip;clearVip=function(){try{localStorage.removeItem(storageKey)}catch{}originalClear()};
 const originalClearToken=clearToken;clearToken=function(){try{localStorage.removeItem(storageKey)}catch{}originalClearToken()};
 try{const saved=JSON.parse(localStorage.getItem(storageKey)||"null");if(saved&&typeof saved.token==="string"&&/^[a-f0-9]{48}$/.test(saved.token)&&saved.expires>Date.now()&&!vipToken)rememberToken(saved.token)}catch{}
 form.onsubmit=async e=>{
  if(legacy){try{localStorage.removeItem(storageKey)}catch{}return previous.call(form,e)}
  e.preventDefault();if(!/^\d{6}$/.test(code.value)||!phone.value.trim())return;
  const b=$("vipLoginSubmit");if(b.disabled)return;b.disabled=true;
  const epoch=++vipEpoch;vipVerifyFlight=null;status.textContent="Đang xác thực PIN…";
  try{
   const r=await vipApi("/api/vip/pin-login",{phone:phone.value.trim(),pin:code.value,remember:remember.checked},"");
   if(epoch!==vipEpoch)return;
   if(r.deviceBound!==true||!/^[a-f0-9]{48}$/.test(r.token||""))throw Error("Phiên VIP không hợp lệ.");
   rememberToken(r.token);
   const check=await vipApi("/api/vip/status",undefined,r.token);
   if(epoch!==vipEpoch||vipToken!==r.token)return;
   if(check.vip!==true||check.deviceBound!==true||Number(check.expires)<=Date.now())throw Error("Không xác thực được phiên VIP.");
   setVipState(check);
   try{await forgetVipCredential()}catch{}
   try{if(remember.checked)localStorage.setItem(storageKey,JSON.stringify({token:r.token,expires:check.expires}));else localStorage.removeItem(storageKey)}catch{}
   code.value="";vipAutoError="";dialog.close();if(submitted)summary();else{$("feedback").replaceChildren();updateReviewButtons()}
  }catch(err){if(epoch===vipEpoch){status.textContent=err.status===404?"Máy chủ chưa hỗ trợ PIN. Hãy dùng CODE cũ hoặc liên hệ thầy.":err.message}}
  finally{b.disabled=false}
 };
 mode(false);
 if(vipToken)verifyVip().catch(()=>{});
})();