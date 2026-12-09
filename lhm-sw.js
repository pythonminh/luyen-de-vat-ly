// Network-only service worker: never cache VIP keys, exam pages or responses.
self.addEventListener("install",()=>{});
self.addEventListener("activate",()=>{});
self.addEventListener("fetch",e=>{if(e.request.method==="GET"&&new URL(e.request.url).origin===self.location.origin)e.respondWith(fetch(e.request))});
