// Navegación giro a giro. Funciona también con la pantalla apagada o con otra app
// abierta: iOS sigue entregando la ubicación a la tarea en segundo plano y la voz
// sigue hablando (modo de audio "reproducir en segundo plano").
import { setAudioModeAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import * as TaskManager from 'expo-task-manager';
import { fetchRoute, type Options, type Trip } from './api';
import { distAlong, nearest, type Pt } from './geo';

const TASK = 'rutasmoto-navegacion';

export type NavState = {
  active: boolean;
  waitingGPS: boolean;
  k: number; // maniobra siguiente
  dist: number; // metros hasta la maniobra
  instr: string;
  next: string;
  ty: number;
  off: boolean;
  offMsg: string;
  remainingKm: number;
  remainingS: number;
  speedKmh: number | null;
  arrived: boolean;
};

const idle: NavState = {
  active: false, waitingGPS: false, k: 0, dist: 0, instr: '', next: '', ty: 0, off: false, offMsg: '',
  remainingKm: 0, remainingS: 0, speedKmh: null, arrived: false,
};

let state: NavState = idle;
let trip: Trip | null = null;
let dest: Pt | null = null;
let destName = '';
let opts: Options | null = null;
let segIdx = 0;
let offCount = 0;
let announced = new Set<string>();
let lastReroute = 0;
let rerouting = false;
let offlineWarned = false;
let voiceId: string | undefined;
let voiceOn = true;

const listeners = new Set<(s: NavState) => void>();
const tripListeners = new Set<(t: Trip) => void>();
const posListeners = new Set<(p: Pt) => void>();

export const getNavState = () => state;
export function onNavState(fn: (s: NavState) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Se llama cuando la ruta se recalcula durante la navegación. */
export function onTripChange(fn: (t: Trip) => void) {
  tripListeners.add(fn);
  return () => tripListeners.delete(fn);
}
export function onNavPosition(fn: (p: Pt) => void) {
  posListeners.add(fn);
  return () => posListeners.delete(fn);
}
function emit(s: Partial<NavState>) {
  state = { ...state, ...s };
  listeners.forEach((f) => f(state));
}

// ---------- Voz ----------
async function pickVoice() {
  if (voiceId !== undefined) return;
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    const es = voices.filter((v) => v.language?.toLowerCase().startsWith('es'));
    const rank = (v: Speech.Voice) =>
      (/es-(MX|US|419|CO|EC)/i.test(v.language) ? 2 : 0) + (v.quality === Speech.VoiceQuality.Enhanced ? 1 : 0);
    es.sort((a, b) => rank(b) - rank(a));
    voiceId = es[0]?.identifier || '';
  } catch {
    voiceId = '';
  }
}

export function say(text: string) {
  if (!voiceOn || !text) return;
  Speech.stop();
  Speech.speak(text, {
    language: 'es-ES',
    voice: voiceId || undefined,
    rate: 1.0,
    useApplicationAudioSession: true,
  });
}

export function setVoice(on: boolean) {
  voiceOn = on;
  if (!on) Speech.stop();
}

// ---------- Tarea de ubicación (también en segundo plano) ----------
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const loc = data.locations[data.locations.length - 1];
  onLocation(loc);
});

function onLocation(loc: Location.LocationObject) {
  if (!trip || !state.active) return;
  const pos: Pt = [loc.coords.latitude, loc.coords.longitude];
  posListeners.forEach((f) => f(pos));
  const acc = loc.coords.accuracy ?? 20;
  const speed = loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null;
  const t = trip;
  const [i, d] = nearest(pos, t.shape, segIdx);
  segIdx = i;

  if (d > acc + 50) {
    offCount++;
    if (offCount >= 3) {
      emit({ waitingGPS: false, off: true, offMsg: 'Recalculando…', dist: d, speedKmh: speed != null ? speed * 3.6 : null });
      if (offCount === 3) say('Fuera de la ruta');
      maybeReroute(pos);
      return;
    }
  } else {
    offCount = 0;
    offlineWarned = false;
  }

  let k = t.man.findIndex((m) => m.i > i);
  if (k < 0) k = t.man.length - 1;
  const m = t.man[k];
  const dm = distAlong(t.shape, i, pos, m.i);

  let remKm = dm / 1000;
  let remS = k > 0 ? (t.man[k - 1].s * dm) / 1000 / Math.max(t.man[k - 1].km, 0.001) : 0;
  for (let j = k; j < t.man.length; j++) {
    remKm += t.man[j].km;
    remS += t.man[j].s;
  }

  emit({
    waitingGPS: false, off: false, offMsg: '', k, dist: dm, instr: m.t, ty: m.ty,
    next: t.man[k + 1] ? t.man[k + 1].t : '', remainingKm: remKm, remainingS: remS,
    speedKmh: speed != null ? speed * 3.6 : null,
  });

  // Avisos de voz: lejos (solo a buena velocidad), cerca y en el giro.
  const fast = (speed ?? 0) > 12; // > ~43 km/h
  if (k === t.man.length - 1) {
    if (dm < 35 && !announced.has('fin')) {
      announced.add('fin');
      say('Has llegado a tu destino');
      emit({ arrived: true });
      stopNavigation();
    } else if (dm < 300 && dm > 60 && !announced.has(k + 'n')) {
      announced.add(k + 'n');
      say(`En ${Math.round(dm / 50) * 50} metros, llegarás a tu destino`);
    }
    return;
  }
  if (fast && dm <= 1200 && dm >= 600 && !announced.has(k + 'f')) {
    announced.add(k + 'f');
    say(`${dm >= 950 ? 'En un kilómetro' : `En ${Math.round(dm / 100) * 100} metros`}, ${m.v}`);
  } else if (dm <= (fast ? 400 : 250) && dm > 70 && !announced.has(k + 'n')) {
    announced.add(k + 'n');
    say(`En ${Math.round(dm / 50) * 50} metros, ${m.v}`);
  } else if (dm <= 70 && !announced.has(k + 'a')) {
    announced.add(k + 'a');
    announced.add(k + 'n');
    say(m.v);
  }
}

async function maybeReroute(pos: Pt) {
  if (!dest || !opts || rerouting || Date.now() - lastReroute < 20000) return;
  rerouting = true;
  lastReroute = Date.now();
  try {
    const trips = await fetchRoute(pos, dest, opts);
    trip = trips[0];
    segIdx = 0;
    offCount = 0;
    announced = new Set();
    offlineWarned = false;
    tripListeners.forEach((f) => f(trips[0]));
    emit({ off: false, offMsg: '' });
    say('Ruta recalculada. ' + (trips[0].man[0]?.v || ''));
  } catch {
    emit({ offMsg: 'Sin conexión: regresa a la línea amarilla' });
    if (!offlineWarned) {
      offlineWarned = true;
      say('No hay conexión para recalcular. Regresa a la ruta marcada.');
    }
  } finally {
    rerouting = false;
  }
}

// ---------- Iniciar / detener ----------
export async function startNavigation(t: Trip, to: Pt, toName: string, o: Options): Promise<string | null> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    return 'Necesito permiso de ubicación. Actívalo en Ajustes > Privacidad > Localización > Rutas en moto.';
  }
  trip = t;
  dest = to;
  destName = toName;
  opts = o;
  segIdx = 0;
  offCount = 0;
  announced = new Set();
  voiceOn = o.voice;
  emit({ ...idle, active: true, waitingGPS: true, instr: t.man[0]?.t || '', remainingKm: t.km, remainingS: t.s });
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers', // baja la música mientras habla
    });
  } catch {}
  await pickVoice();
  try {
    await activateKeepAwakeAsync('nav');
  } catch {}
  try {
    if (await TaskManager.isTaskRegisteredAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.BestForNavigation,
      activityType: Location.ActivityType.AutomotiveNavigation,
      distanceInterval: 5,
      timeInterval: 1000,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'Rutas en moto',
        notificationBody: 'Navegando hacia ' + toName,
      },
    });
  } catch (e: any) {
    emit({ ...idle });
    return 'No pude iniciar el GPS: ' + (e?.message || e);
  }
  say('Iniciando ruta hacia ' + (toName || 'tu destino') + '. ' + (t.man[0]?.v || ''));
  return null;
}

export async function stopNavigation() {
  try {
    if (await TaskManager.isTaskRegisteredAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  } catch {}
  try {
    deactivateKeepAwake('nav');
  } catch {}
  const arrived = state.arrived;
  emit({ ...idle, arrived });
}

/** Ruta actual de la navegación (puede haber cambiado por un recálculo). */
export const currentTrip = () => trip;
export const currentDestName = () => destName;
