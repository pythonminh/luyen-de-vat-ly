/* Link chia sẻ dùng địa chỉ chính thức: pythonminh.github.io/lop_hoc_thay_minh */
(()=>{
 const OFFICIAL="https://pythonminh.github.io/lop_hoc_thay_minh/";
 function official(href){
  try{
   const u=new URL(href,location.href);
   if(u.origin!==location.origin||!u.pathname.includes("/luyen-de-vat-ly/"))return href;
   const page=(u.pathname.split("/").pop()||"index.html").replace(/\.html$/,"");
   const o=new URL(OFFICIAL);
   if(page&&page!=="index")o.searchParams.set("p",page);
   for(const [k,v] of u.searchParams)o.searchParams.set(k,v);
   o.hash=u.hash;return o.href;
  }catch{return href}
 }
 window.lhmOfficialUrl=official;
 if(typeof link==="function"){const o=link;link=function(){return official(o.apply(this,arguments))}}
 if(typeof sharePanel==="function"){const o=sharePanel;sharePanel=function(url,...r){return o.call(this,official(url),...r)}}
 // Đang chạy trong trang chính thức: báo địa chỉ hiện tại để thanh địa chỉ luôn đúng.
 if(window.top!==window){
  let last="";
  const tick=()=>{if(location.href!==last){last=location.href;try{parent.postMessage({lhmUrl:official(location.href),title:document.title},OFFICIAL.slice(0,-"/lop_hoc_thay_minh/".length))}catch{}}};
  setInterval(tick,700);addEventListener("hashchange",tick);tick();
 }
})();
