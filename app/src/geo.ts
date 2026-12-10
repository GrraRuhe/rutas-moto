// Utilidades geográficas. Los puntos se guardan como [lat, lon] (igual que el prototipo web).
export type Pt = [number, number];

const R = 6371000;
const rad = Math.PI / 180;

/** Distancia en metros entre dos puntos. */
export function dist(a: Pt, b: Pt): number {
  const dl = (b[0] - a[0]) * rad;
  const dn = (b[1] - a[1]) * rad;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Proyección local en metros de p respecto a ref. */
function xy(p: Pt, ref: Pt): [number, number] {
  return [(p[1] - ref[1]) * rad * R * Math.cos(ref[0] * rad), (p[0] - ref[0]) * rad * R];
}

/** Índice del segmento de la línea más cercano a p (buscando cerca de `from`) y distancia en metros. */
export function nearest(p: Pt, shape: Pt[], from: number): [number, number] {
  let best = 1e12;
  let bi = from;
  const lo = Math.max(0, from - 30);
  const hi = Math.min(shape.length - 1, from + 400);
  for (let i = lo; i < hi; i++) {
    const a = xy(shape[i], p);
    const b = xy(shape[i + 1], p);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy;
    let u = L2 ? -(a[0] * dx + a[1] * dy) / L2 : 0;
    u = Math.max(0, Math.min(1, u));
    const d = Math.hypot(a[0] + u * dx, a[1] + u * dy);
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return [bi, best];
}

/** Distancia en metros desde p (sobre el segmento i0) hasta el vértice i1 siguiendo la línea. */
export function distAlong(shape: Pt[], i0: number, p: Pt, i1: number): number {
  let d = 0;
  let prev = p;
  for (let i = i0 + 1; i <= i1 && i < shape.length; i++) {
    d += dist(prev, shape[i]);
    prev = shape[i];
  }
  return d;
}

/** Decodifica una polilínea codificada de Valhalla (precisión 6). */
export function decode(str: string, prec = 6): Pt[] {
  let i = 0;
  let lat = 0;
  let lng = 0;
  const out: Pt[] = [];
  const f = Math.pow(10, prec);
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b: number;
      let s = 0;
      let r = 0;
      do {
        b = str.charCodeAt(i++) - 63;
        r |= (b & 31) << s;
        s += 5;
      } while (b >= 32);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k) lng += d;
      else lat += d;
    }
    out.push([lat / f, lng / f]);
  }
  return out;
}

/** [oeste, sur, este, norte] */
export type Bounds = [number, number, number, number];

export function bboxOf(pts: Pt[], padDeg = 0): Bounds {
  const b: Bounds = [180, 90, -180, -90];
  for (const p of pts) {
    b[0] = Math.min(b[0], p[1]);
    b[1] = Math.min(b[1], p[0]);
    b[2] = Math.max(b[2], p[1]);
    b[3] = Math.max(b[3], p[0]);
  }
  return [b[0] - padDeg, b[1] - padDeg, b[2] + padDeg, b[3] + padDeg];
}

/** Cuadro de `km` kilómetros alrededor de un punto. */
export function boxAround(p: Pt, km: number): Bounds {
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.max(0.2, Math.cos(p[0] * rad)));
  return [p[1] - dLon, p[0] - dLat, p[1] + dLon, p[0] + dLat];
}

/**
 * Parte una ruta en cuadros pequeños que siguen la línea, para descargar
 * el mapa detallado solo alrededor de la ruta (no todo el rectángulo).
 */
export function corridorBoxes(shape: Pt[], stepKm = 6, padKm = 1.2): Bounds[] {
  const boxes: Bounds[] = [];
  let chunk: Pt[] = [];
  let acc = 0;
  for (let i = 0; i < shape.length; i++) {
    const p = shape[i];
    if (chunk.length) acc += dist(chunk[chunk.length - 1], p) / 1000;
    chunk.push(p);
    if (acc >= stepKm || i === shape.length - 1) {
      const b = bboxOf(chunk);
      const c: Pt = [(b[1] + b[3]) / 2, (b[0] + b[2]) / 2];
      const padLat = padKm / 111.32;
      const padLon = padKm / (111.32 * Math.cos(c[0] * rad));
      boxes.push([b[0] - padLon, b[1] - padLat, b[2] + padLon, b[3] + padLat]);
      chunk = [p];
      acc = 0;
    }
  }
  return boxes;
}

/** Número aproximado de teselas de un cuadro entre dos zooms (para avisar el tamaño). */
export function tileCount(b: Bounds, minZ: number, maxZ: number): number {
  const lon2x = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
  const lat2y = (lat: number, z: number) => {
    const r = lat * rad;
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
  };
  let n = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const w = Math.floor(lon2x(b[2], z)) - Math.floor(lon2x(b[0], z)) + 1;
    const h = Math.floor(lat2y(b[1], z)) - Math.floor(lat2y(b[3], z)) + 1;
    n += w * h;
  }
  return n;
}

export const fmtD = (km: number) =>
  km < 1 ? Math.round((km * 1000) / 10) * 10 + ' m' : (km < 10 ? km.toFixed(1) : Math.round(km)) + ' km';

export const fmtT = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};

/** Icono de la maniobra según el tipo de Valhalla. */
export const maneuverIcon = (ty: number) =>
  (({ 1: '●', 2: '●', 3: '●', 4: '⚑', 5: '⚑', 6: '⚑', 7: '↑', 8: '↑', 9: '↗', 10: '↱', 11: '↳', 12: '↶', 13: '↶',
    14: '↲', 15: '↰', 16: '↖', 17: '↑', 18: '↗', 19: '↖', 20: '↗', 21: '↖', 22: '↑', 23: '↗', 24: '↖', 25: '⇉',
    26: '⟳', 27: '⟳', 28: '⛴', 29: '⛴', 37: '↗', 38: '↖' }) as Record<number, string>)[ty] || '↑';

export const toLngLat = (p: Pt): [number, number] => [p[1], p[0]];
