// Mapas sin internet: descargas de MapLibre ("offline packs") agrupadas por nombre.
import { OfflineManager, type OfflinePack } from '@maplibre/maplibre-react-native';
import { boxAround, corridorBoxes, bboxOf, tileCount, type Bounds, type Pt } from './geo';

/** Ecuador continental (sin Galápagos). */
export const ECUADOR: Bounds = [-81.1, -5.05, -75.18, 1.5];

export type Group = {
  id: string; // identificador del grupo
  name: string;
  kind: 'pais' | 'zona' | 'ruta';
  at: number;
  packs: OfflinePack[];
  mb: number;
  complete: boolean;
};

type Part = { bounds: Bounds; minZoom: number; maxZoom: number };

export type Plan = { id: string; name: string; kind: Group['kind']; parts: Part[]; tiles: number };

// Las teselas de OpenFreeMap llegan hasta el zoom 14; más cerca el mapa las amplía solo.
const MAXZ = 14;

export function planEcuador(): Plan {
  const parts = [{ bounds: ECUADOR, minZoom: 0, maxZoom: 11 }];
  return { id: 'ecuador', name: 'Ecuador (carreteras y ciudades)', kind: 'pais', parts, tiles: count(parts) };
}

export function planZone(center: Pt, name: string, km = 15): Plan {
  const parts = [{ bounds: boxAround(center, km), minZoom: 10, maxZoom: MAXZ }];
  return { id: 'zona-' + Date.now(), name, kind: 'zona', parts, tiles: count(parts) };
}

export function planRoute(shape: Pt[], name: string): Plan {
  const parts: Part[] = [{ bounds: bboxOf(shape, 0.05), minZoom: 6, maxZoom: 10 }];
  for (const b of corridorBoxes(shape)) parts.push({ bounds: b, minZoom: 11, maxZoom: MAXZ });
  return { id: 'ruta-' + Date.now(), name, kind: 'ruta', parts, tiles: count(parts) };
}

function count(parts: Part[]) {
  return parts.reduce((n, p) => n + tileCount(p.bounds, p.minZoom, p.maxZoom), 0);
}

/** Tamaño aproximado en MB (teselas vectoriales de ~20 KB de promedio). */
export const estimateMB = (tiles: number) => Math.max(1, Math.round((tiles * 20) / 1024));

let configured = false;
function setup() {
  if (configured) return;
  configured = true;
  try {
    OfflineManager.setTileCountLimit(200000);
    OfflineManager.setProgressEventThrottle(500);
  } catch {}
}

/**
 * Descarga un plan. `onProgress` recibe de 0 a 1.
 * Las partes se bajan una tras otra para no saturar la señal.
 */
export async function download(
  plan: Plan,
  mapStyle: string,
  onProgress: (fraction: number, mb: number) => void,
): Promise<void> {
  setup();
  const total = plan.tiles || 1;
  let doneTiles = 0;
  let doneBytes = 0;
  for (let k = 0; k < plan.parts.length; k++) {
    const part = plan.parts[k];
    const partTiles = tileCount(part.bounds, part.minZoom, part.maxZoom);
    await new Promise<void>((resolve, reject) => {
      let finished = false;
      OfflineManager.createPack(
        {
          mapStyle,
          bounds: part.bounds,
          minZoom: part.minZoom,
          maxZoom: part.maxZoom,
          metadata: { group: plan.id, name: plan.name, kind: plan.kind, at: Date.now(), part: k, of: plan.parts.length },
        },
        (_pack, st) => {
          const frac = st.percentage / 100;
          onProgress((doneTiles + frac * partTiles) / total, (doneBytes + st.completedResourceSize) / 1048576);
          if (st.state === 'complete' && !finished) {
            finished = true;
            doneBytes += st.completedResourceSize;
            resolve();
          }
        },
        (_pack, err) => {
          if (!finished) {
            finished = true;
            reject(new Error(err.message));
          }
        },
      ).catch(reject);
    });
    doneTiles += partTiles;
  }
  onProgress(1, doneBytes / 1048576);
}

export async function listGroups(): Promise<Group[]> {
  setup();
  const packs = await OfflineManager.getPacks();
  const groups: Record<string, Group> = {};
  for (const p of packs) {
    const m = (p.metadata || {}) as any;
    const id = String(m.group || p.id);
    const g = (groups[id] ||= {
      id,
      name: String(m.name || 'Mapa guardado'),
      kind: (m.kind as Group['kind']) || 'zona',
      at: Number(m.at) || 0,
      packs: [],
      mb: 0,
      complete: true,
    });
    g.packs.push(p);
    try {
      const st = await p.status();
      g.mb += st.completedResourceSize / 1048576;
      if (st.state !== 'complete' && st.percentage < 100) g.complete = false;
    } catch {}
    (g as any).of = Number(m.of) || 1;
  }
  for (const g of Object.values(groups)) if (g.packs.length < (g as any).of) g.complete = false;
  return Object.values(groups).sort((a, b) => b.at - a.at);
}

export async function deleteGroup(g: Group) {
  for (const p of g.packs) {
    try {
      await OfflineManager.deletePack(p.id);
    } catch {}
  }
}

export async function hasAny(): Promise<boolean> {
  try {
    setup();
    return (await OfflineManager.getPacks()).length > 0;
  } catch {
    return false;
  }
}
