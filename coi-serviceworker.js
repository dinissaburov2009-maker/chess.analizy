/* Включает многопоточность (SharedArrayBuffer) на хостингах без своих заголовков, например GitHub Pages */
if(typeof window==='undefined'){
  self.addEventListener('install',()=>self.skipWaiting());
  self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
  self.addEventListener('fetch',e=>{
    const r=e.request;if(r.cache==='only-if-cached'&&r.mode!=='same-origin')return;
    e.respondWith(fetch(r).then(res=>{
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
