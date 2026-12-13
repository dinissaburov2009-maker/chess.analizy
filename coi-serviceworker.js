/* Включает многопоточность (SharedArrayBuffer) на хостингах без своих заголовков, например GitHub Pages */
if(typeof window==='undefined'){
  self.addEventListener('install',()=>self.skipWaiting());
  self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
  self.addEventListener('fetch',e=>{
    const r=e.request;if(r.cache==='only-if-cached'&&r.mode!=='same-origin')return;
    if(/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(r.url))return; // связь с Termux идёт напрямую, мимо воркера (иначе поток SSE рвётся и дублируется)
    const heavy=r.method==='GET'&&/\/(pieces|maia|sf)\/|chess\.min\.js$/.test(r.url);
    const get=heavy?caches.open('static1').then(c=>c.match(r).then(hit=>hit||fetch(r).then(x=>{if(x.status===200)c.put(r,x.clone());return x}))):fetch(r);
    e.respondWith(get.then(res=>{
      if(res.status===0)return res;
      const h=new Headers(res.headers);
      h.set('Cross-Origin-Embedder-Policy','credentialless');
      h.set('Cross-Origin-Opener-Policy','same-origin');
      return new Response(res.body,{status:res.status,statusText:res.statusText,headers:h});
    }).catch(()=>fetch(r)));
  });
}else if(!window.crossOriginIsolated&&window.isSecureContext&&'serviceWorker' in navigator&&!sessionStorage.getItem('coi')){
  sessionStorage.setItem('coi','1');
  navigator.serviceWorker.register(document.currentScript.src).then(()=>navigator.serviceWorker.ready).then(()=>location.reload()).catch(()=>{});
}
