// Guarda la app y las partes del mapa que ya viste, para usarlas sin conexión.
const APP='rutasmoto-app-v3', TILES='rutasmoto-tiles-v1', MAX_TILES=4000;
const SHELL=['./','index.html','manifest.webmanifest','icon.svg',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(APP).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(self.clients.claim())});
async function trim(){const c=await caches.open(TILES);const k=await c.keys();for(let i=0;i<k.length-MAX_TILES;i++)await c.delete(k[i])}
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET')return;
  if(u.hostname==='tile.openstreetmap.org'){ // mapa: primero lo guardado
    e.respondWith(caches.open(TILES).then(async c=>{const hit=await c.match(e.request);if(hit)return hit;
      const r=await fetch(e.request);if(r.ok||r.type==='opaque'){c.put(e.request,r.clone());trim()}return r}));
    return;
  }
  if(u.hostname.endsWith('openstreetmap.org')||u.hostname.endsWith('openstreetmap.de'))return; // búsqueda y rutas: siempre en línea
  // app, Leaflet y fuentes: red primero, guardado si no hay conexión
  e.respondWith(fetch(e.request).then(r=>{if(r.ok||r.type==='opaque'){const cl=r.clone();caches.open(APP).then(c=>c.put(e.request,cl))}return r})
    .catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
