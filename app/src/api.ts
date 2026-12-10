// Servicios en línea: rutas (Valhalla, perfil moto) y búsqueda de lugares (Nominatim).
import { decode, type Pt } from './geo';

const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Nominatim pide que cada app se identifique con un User-Agent propio.
const UA = 'RutasMoto/1.0 (app iPhone)';

export type Options = {
  avoidHighways: boolean;
  avoidDirt: boolean;
  avoidTolls: boolean;
  avoidFerry: boolean;
  voice: boolean;
};

export const defaultOptions: Options = {
  avoidHighways: true,
  avoidDirt: true,
  avoidTolls: false,
  avoidFerry: true,
  voice: true,
};

export type Maneuver = {
  t: string; // instrucción escrita
  v: string; // instrucción para la voz
  km: number;
  s: number;
  i: number; // índice del punto de la línea donde empieza
  ty: number;
  st: string;
  rough: boolean;
  toll: boolean;
  gate: boolean;
  ferry: boolean;
  hwy: boolean;
};

export type Trip = {
  km: number;
  s: number;
  hwy: boolean;
  toll: boolean;
  ferry: boolean;
  shape: Pt[];
  man: Maneuver[];
};

/** Preferencias de Valhalla para moto (mismas que el prototipo web, probadas Quito→Baños). */
function costing(o: Options) {
  return {
    motorcycle: {
      use_highways: o.avoidHighways ? 0.3 : 0.8,
      use_trails: o.avoidDirt ? 0.0 : 0.4,
      exclude_unpaved: o.avoidDirt,
      use_tolls: o.avoidTolls ? 0.0 : 0.5,
      use_ferry: o.avoidFerry ? 0.0 : 0.5,
      use_living_streets: 0.2,
      shortest: false,
    },
  };
}

function withTimeout(ms: number) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return { signal: ac.signal, done: () => clearTimeout(t) };
}

function pack(t: any): Trip {
  const leg = t.legs[0];
  const shape = decode(leg.shape);
  return {
    km: t.summary.length,
    s: t.summary.time,
    hwy: !!t.summary.has_highway,
    toll: !!t.summary.has_toll,
    ferry: !!t.summary.has_ferry,
    shape: shape.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)] as Pt),
    man: leg.maneuvers.map((m: any) => ({
      t: m.instruction,
      v: m.verbal_pre_transition_instruction || m.instruction,
      km: m.length,
      s: m.time,
      i: m.begin_shape_index,
      ty: m.type,
      st: (m.street_names || []).join(', '),
      rough: !!m.rough,
      toll: !!m.toll,
      gate: !!m.gate,
      ferry: !!m.ferry,
      hwy: !!m.highway,
    })),
  };
}

/** Calcula la ruta en moto. Devuelve la recomendada primero y luego las alternativas. */
export async function fetchRoute(from: Pt, to: Pt, o: Options): Promise<Trip[]> {
  const body = {
    locations: [
      { lat: from[0], lon: from[1], type: 'break' },
      { lat: to[0], lon: to[1], type: 'break' },
    ],
    costing: 'motorcycle',
    costing_options: costing(o),
    alternates: 2,
    units: 'kilometers',
    directions_options: { units: 'kilometers', language: 'es-ES' },
  };
  const to_ = withTimeout(25000);
  try {
    // GET con ?json= (igual que el prototipo web, probado con el servidor público).
    const res = await fetch(VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(body)), {
      signal: to_.signal,
    });
    const js = await res.json();
    if (!js.trip) throw new Error(js.error || 'Sin ruta');
    const trips = [js.trip, ...(js.alternates || []).map((a: any) => a.trip)].map(pack);
    if (!(trips[0].km > 0.05)) throw new Error('El origen y el destino están casi en el mismo lugar');
    return trips;
  } finally {
    to_.done();
  }
}

export type Place = { name: string; detail: string; p: Pt };

/** Busca lugares (prioriza Ecuador y países vecinos, cerca de `near`). */
export async function searchPlaces(q: string, near?: Pt): Promise<Place[]> {
  const c = near || [-1.65, -78.65];
  const u =
    `${NOMINATIM}?format=jsonv2&limit=8&accept-language=es&countrycodes=ec,co,pe` +
    `&q=${encodeURIComponent(q)}&viewbox=${c[1] - 3},${c[0] + 3},${c[1] + 3},${c[0] - 3}`;
  const to_ = withTimeout(15000);
  try {
    const res = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'es' }, signal: to_.signal });
    const js: any[] = await res.json();
    return js.map((x) => ({
      name: x.name || String(x.display_name).split(',')[0],
      detail: x.display_name,
      p: [+x.lat, +x.lon] as Pt,
    }));
  } finally {
    to_.done();
  }
}
