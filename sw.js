// Guarda la app para abrirla sin conexión. El mapa lo guarda la propia página (caché "rutasmoto-mapa-v1").
const APP='rutasmoto-app-v6';
const SHELL=['./','index.html','manifest.webmanifest','icon.svg',
  'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.css',
  'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(APP).then(c=>c.addAll(SHELL)).catch(()=>{}).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('rutasmoto-app-')&&k!==APP||k==='rutasmoto-tiles-v1').map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET')return;
  if(/openstreetmap\.(org|de)$|openfreemap\.org$/.test(u.hostname))return; // mapa, búsqueda y rutas: los maneja la página
  // app, MapLibre y fuentes: red primero, guardado si no hay conexión
  e.respondWith(fetch(e.request).then(r=>{if(r.ok||r.type==='opaque'){const cl=r.clone();caches.open(APP).then(c=>c.put(e.request,cl))}return r})
    .catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
