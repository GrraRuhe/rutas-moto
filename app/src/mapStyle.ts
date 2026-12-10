// Estilo del mapa (OpenFreeMap "liberty") guardado en el celular.
//
// Por qué: OpenFreeMap publica una versión nueva de las teselas cada semana y su
// estilo apunta siempre a la última. Si usáramos la dirección remota, al
// actualizarse dejarían de coincidir con los mapas descargados para usar sin
// internet. Por eso guardamos una copia del estilo con la versión "fijada" y
// tanto el mapa como las descargas usan exactamente las mismas direcciones.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';

const OFM = 'https://tiles.openfreemap.org';
export const REMOTE_STYLE = OFM + '/styles/liberty';
const KEY = 'rutasmoto.estilo.v1';

type Pin = { tiles: string; at: number };

const styleFile = () => new File(Paths.document, 'estilo-mapa.json');

async function getJSON(url: string, ms = 12000): Promise<any> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function tileAlive(tpl: string): Promise<boolean> {
  try {
    const r = await fetch(tpl.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'));
    return r.ok;
  } catch {
    return true; // sin conexión: no sabemos, mantenemos la versión
  }
}

async function writeStyle(): Promise<Pin> {
  const style = await getJSON(REMOTE_STYLE);
  let pin: Pin | null = null;
  for (const k of Object.keys(style.sources || {})) {
    const src = style.sources[k];
    if (src.type === 'vector' && src.url) {
      const tj = await getJSON(src.url);
      delete src.url;
      src.tiles = tj.tiles;
      src.minzoom = tj.minzoom ?? 0;
      src.maxzoom = tj.maxzoom ?? 14;
      if (tj.attribution) src.attribution = tj.attribution;
      if (tj.bounds) src.bounds = tj.bounds;
      if (!pin) pin = { tiles: tj.tiles[0], at: Date.now() };
    }
  }
  if (!pin) throw new Error('Estilo sin teselas');
  const f = styleFile();
  f.write(JSON.stringify(style));
  await AsyncStorage.setItem(KEY, JSON.stringify(pin));
  return pin;
}

export type StyleState = {
  /** Lo que se pasa al mapa y a las descargas. */
  uri: string;
  /** true si la versión de los mapas guardados ya no existe en internet y conviene descargarlos de nuevo. */
  refreshed: boolean;
};

/**
 * Prepara el estilo. Con internet: crea o renueva la copia local.
 * Sin internet: usa la copia guardada.
 * `hasOfflineMaps`: si hay mapas descargados, se mantiene la versión fijada mientras siga existiendo.
 */
export async function ensureStyle(hasOfflineMaps: boolean): Promise<StyleState> {
  const f = styleFile();
  const raw = await AsyncStorage.getItem(KEY);
  const pin: Pin | null = raw ? JSON.parse(raw) : null;
  if (f.exists && pin) {
    const old = Date.now() - pin.at > 6 * 864e5;
    if (!hasOfflineMaps && old) {
      try {
        await writeStyle();
      } catch {}
      return { uri: f.uri, refreshed: false };
    }
    if (hasOfflineMaps && old && !(await tileAlive(pin.tiles))) {
      try {
        await writeStyle();
        return { uri: f.uri, refreshed: true };
      } catch {}
    }
    return { uri: f.uri, refreshed: false };
  }
  try {
    await writeStyle();
    return { uri: f.uri, refreshed: false };
  } catch {
    // Primera vez y sin internet: no hay nada guardado todavía.
    return { uri: REMOTE_STYLE, refreshed: false };
  }
}

/** Fuerza a bajar la versión más nueva del mapa (antes de volver a descargar zonas). */
export async function renewStyle(): Promise<string> {
  await writeStyle();
  return styleFile().uri;
}
