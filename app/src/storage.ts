// Datos guardados en el celular (funcionan sin internet).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { defaultOptions, type Options, type Trip } from './api';
import type { Pt } from './geo';

const KEY = 'rutasmoto.app.v1';

export type SavedRoute = {
  from: Pt;
  fromName: string | null; // null = mi ubicación GPS
  to: Pt;
  toName: string;
  trips: Trip[];
  at: number;
};

export type Recent = { name: string; p: Pt };

export type Saved = {
  options: Options;
  route: SavedRoute | null;
  recents: Recent[];
  view?: { center: [number, number]; zoom: number };
};

export async function loadAll(): Promise<Saved> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const s = raw ? JSON.parse(raw) : {};
    return {
      options: { ...defaultOptions, ...(s.options || {}) },
      route: s.route || null,
      recents: s.recents || [],
      view: s.view,
    };
  } catch {
    return { options: defaultOptions, route: null, recents: [] };
  }
}

export async function saveSome(part: Partial<Saved>) {
  try {
    const cur = await loadAll();
    await AsyncStorage.setItem(KEY, JSON.stringify({ ...cur, ...part }));
  } catch {}
}

export function addRecent(list: Recent[], r: Recent): Recent[] {
  const same = (a: Recent) => Math.abs(a.p[0] - r.p[0]) < 1e-4 && Math.abs(a.p[1] - r.p[1]) < 1e-4;
  return [r, ...list.filter((x) => !same(x))].slice(0, 8);
}
