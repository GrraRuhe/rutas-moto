import {
  Camera,
  type CameraRef,
  GeoJSONSource,
  Layer,
  Map as MapView,
  type MapRef,
  Marker,
  UserLocation,
} from '@maplibre/maplibre-react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchRoute, searchPlaces, type Options, type Place, type Trip } from './src/api';
import { bboxOf, dist, fmtD, fmtT, maneuverIcon, toLngLat, type Pt } from './src/geo';
import {
  getNavState,
  type NavState,
  onNavPosition,
  onNavState,
  onTripChange,
  setVoice,
  startNavigation,
  stopNavigation,
} from './src/nav';
import * as Offline from './src/offline';
import { ensureStyle, REMOTE_STYLE, renewStyle } from './src/mapStyle';
import { addRecent, loadAll, type Recent, saveSome } from './src/storage';

const C = {
  bg: '#16181b',
  card: '#202327',
  line: '#30343a',
  ink: '#f2f2ee',
  mut: '#a3a8ae',
  acc: '#ffc400',
  ok: '#3ccf7a',
  bad: '#ff5a4f',
};

const WEB = 'https://grraruhe.github.io/rutas-moto/';
const ECUADOR_CENTER: [number, number] = [-78.65, -1.65];

type Field = 'from' | 'to';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapRef>(null);
  const camRef = useRef<CameraRef>(null);

  const [styleUri, setStyleUri] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [opts, setOpts] = useState<Options | null>(null);
  const [recents, setRecents] = useState<Recent[]>([]);

  const [me, setMe] = useState<Pt | null>(null);
  const [gpsDenied, setGpsDenied] = useState(false);

  const [from, setFrom] = useState<Pt | null>(null); // null = mi ubicación
  const [fromName, setFromName] = useState('');
  const [to, setTo] = useState<Pt | null>(null);
  const [toName, setToName] = useState('');
  const [field, setField] = useState<Field>('to');
  const [qFrom, setQFrom] = useState('');
  const [qTo, setQTo] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchMsg, setSearchMsg] = useState('');

  const [trips, setTrips] = useState<Trip[]>([]);
  const [sel, setSel] = useState(0);
  const [routing, setRouting] = useState(false);
  const [msg, setMsg] = useState('Escribe a dónde vas o toca el mapa.');
  const [savedNote, setSavedNote] = useState('');
  const [showSteps, setShowSteps] = useState(false);
  const [sheetSmall, setSheetSmall] = useState(false);

  const [nav, setNav] = useState<NavState>(getNavState());
  const [offlineOpen, setOfflineOpen] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((t: string, ms = 3500) => {
    setToast(t);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), ms);
  }, []);

  // ---------- Arranque: datos guardados, estilo del mapa, GPS ----------
  useEffect(() => {
    (async () => {
      const s = await loadAll();
      setOpts(s.options);
      setRecents(s.recents);
      setVoice(s.options.voice);
      if (s.route?.trips?.length) {
        setTrips(s.route.trips);
        setTo(s.route.to);
        setToName(s.route.toName);
        setQTo(s.route.toName);
        if (s.route.fromName) {
          setFrom(s.route.from);
          setFromName(s.route.fromName);
          setQFrom(s.route.fromName);
        }
        setSavedNote(
          'Última ruta guardada (' +
            new Date(s.route.at).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }) +
            ').',
        );
      }
      const hasMaps = await Offline.hasAny();
      const st = await ensureStyle(hasMaps);
      setStyleUri(st.uri);
      if (st.refreshed) {
        Alert.alert(
          'Mapas actualizados',
          'Salió una versión nueva del mapa. Vuelve a descargar tus mapas sin internet en el botón ⤓ para que sigan funcionando sin señal.',
        );
      }
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      const p = await Location.requestForegroundPermissionsAsync();
      if (p.status !== 'granted') {
        setGpsDenied(true);
        return;
      }
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 10 },
        (l) => setMe([l.coords.latitude, l.coords.longitude]),
      );
    })();
    return () => sub?.remove();
  }, []);

  // ---------- Navegación ----------
  useEffect(() => {
    const a = onNavState((s) => setNav(s));
    const b = onTripChange((t) => {
      setTrips([t]);
      setSel(0);
    });
    const c = onNavPosition((p) => setMe(p));
    return () => {
      a();
      b();
      c();
    };
  }, []);

  useEffect(() => {
    if (nav.arrived && !nav.active) showToast('Has llegado a tu destino 🏁', 6000);
  }, [nav.arrived, nav.active, showToast]);

  // ---------- Enlaces compartidos (rutasmoto://ruta?a=lat,lon&an=Nombre&de=...&dn=...) ----------
  const url = Linking.useLinkingURL();
  useEffect(() => {
    if (!url) return;
    const { queryParams } = Linking.parse(url);
    const pa = (k: string): Pt | null => {
      const v = String(queryParams?.[k] ?? '').split(',').map(Number);
      return v.length === 2 && v.every(isFinite) ? [v[0], v[1]] : null;
    };
    const a = pa('a');
    if (!a) return;
    const d = pa('de');
    if (d) {
      setFrom(d);
      const n = String(queryParams?.dn || 'Punto compartido');
      setFromName(n);
      setQFrom(n);
    }
    const an = String(queryParams?.an || 'Destino compartido');
    setTo(a);
    setToName(an);
    setQTo(an);
    setSavedNote('');
    showToast('Ruta compartida abierta. Toca ◎ en "Desde" para salir desde tu ubicación.', 6000);
  }, [url, showToast]);

  // ---------- Calcular ruta ----------
  const origin: Pt | null = from || me;
  const routeKey = useRef('');

  const doRoute = useCallback(
    async (force = false) => {
      if (!opts || !to) return;
      const o = from || me;
      if (!o) {
        setMsg('Falta desde dónde sales: todavía no tengo tu GPS. Escribe el origen en "Desde" o tócalo en el mapa.');
        return;
      }
      if (dist(o, to) < 80) {
        setMsg('El origen y el destino están en el mismo lugar. Elige un destino más lejos.');
        return;
      }
      const key = [o, to, JSON.stringify(opts)].join('|');
      if (!force && key === routeKey.current) return;
      routeKey.current = key;
      setRouting(true);
      setMsg('Calculando la ruta para moto…');
      setSavedNote('');
      try {
        const t = await fetchRoute(o, to, opts);
        setTrips(t);
        setSel(0);
        setMsg('');
        saveSome({ route: { from: o, fromName: from ? fromName : null, to, toName, trips: t, at: Date.now() } });
        fitTrip(t[0]);
      } catch (e: any) {
        routeKey.current = '';
        const offline = /network|abort|failed/i.test(String(e?.message));
        setMsg(
          offline
            ? 'Sin conexión: no puedo calcular una ruta nueva. Si guardaste una ruta, sigue disponible.'
            : 'No encontré ruta: ' + (e?.message || e),
        );
      } finally {
        setRouting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opts, to, from, me && Math.round(me[0] * 1000), me && Math.round(me[1] * 1000), fromName, toName],
  );

  // Recalcula al cambiar destino, origen u opciones (no durante la navegación).
  const meReady = !!me;
  useEffect(() => {
    if (!ready || nav.active || !to) return;
    if (savedNote && trips.length) return; // se mostró la ruta guardada; no gastar datos
    doRoute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, to, from, opts, meReady]);

  const fitTrip = (t: Trip) => {
    const b = bboxOf(t.shape);
    camRef.current?.fitBounds(b, {
      padding: { top: 170 + insets.top, bottom: 330, left: 40, right: 40 },
      duration: 800,
    });
  };

  useEffect(() => {
    if (ready && trips[sel] && !nav.active) {
      const t = setTimeout(() => fitTrip(trips[sel]), 400);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleUri]);

  // ---------- Búsqueda ----------
  const search = async (f: Field) => {
    const q = (f === 'from' ? qFrom : qTo).trim();
    if (!q) return;
    setField(f);
    setSearching(true);
    setSearchMsg('');
    setResults([]);
    try {
      const r = await searchPlaces(q, me || undefined);
      setResults(r);
      if (!r.length) setSearchMsg('No encontré ese lugar. Prueba con ciudad y provincia.');
    } catch {
      setSearchMsg('Sin conexión: la búsqueda necesita internet. Puedes tocar el mapa para fijar el punto, o elegir un lugar reciente.');
    } finally {
      setSearching(false);
    }
  };

  const pick = (pl: { name: string; p: Pt }, f: Field) => {
    Keyboard.dismiss();
    setResults(null);
    setSearchMsg('');
    setSavedNote('');
    if (f === 'from') {
      setFrom(pl.p);
      setFromName(pl.name);
      setQFrom(pl.name);
      setField('to');
      if (!to) camRef.current?.flyTo({ center: toLngLat(pl.p), zoom: 12, duration: 800 });
    } else {
      setTo(pl.p);
      setToName(pl.name);
      setQTo(pl.name);
      const r = addRecent(recents, { name: pl.name, p: pl.p });
      setRecents(r);
      saveSome({ recents: r });
    }
  };

  const useMyLocation = () => {
    setFrom(null);
    setFromName('');
    setQFrom('');
    setField('to');
    setSavedNote('');
    if (!me) showToast(gpsDenied ? 'Activa la ubicación: Ajustes > Privacidad > Localización > Rutas en moto.' : 'Usaré tu GPS en cuanto llegue la señal.');
  };

  const onMapPoint = (lngLat: [number, number], long: boolean) => {
    if (nav.active) return;
    Keyboard.dismiss();
    setResults(null);
    const p: Pt = [lngLat[1], lngLat[0]];
    if (field === 'from' && (long || !from)) {
      pick({ name: 'Punto en el mapa', p }, 'from');
      return;
    }
    if (!to || long) pick({ name: 'Punto en el mapa', p }, 'to');
    else showToast('Mantén presionado el mapa para cambiar el destino.');
  };

  const clearAll = () => {
    stopNavigation();
    setTrips([]);
    setTo(null);
    setToName('');
    setQTo('');
    setFrom(null);
    setFromName('');
    setQFrom('');
    setSavedNote('');
    setShowSteps(false);
    setMsg('Escribe a dónde vas o toca el mapa.');
    routeKey.current = '';
    saveSome({ route: null });
  };

  const setOpt = (k: keyof Options, v: boolean) => {
    if (!opts) return;
    const n = { ...opts, [k]: v };
    setOpts(n);
    setSavedNote('');
    saveSome({ options: n });
    if (k === 'voice') setVoice(v);
  };

  // ---------- Navegar ----------
  const trip = trips[sel];
  const go = async () => {
    if (nav.active) {
      await stopNavigation();
      if (trip) fitTrip(trip);
      return;
    }
    if (!trip || !to || !opts) return;
    // Si la ruta sale de otro lugar y estoy lejos, avisar.
    if (me && dist(me, trip.shape[0]) > 500) {
      showToast('Estás lejos del inicio de la ruta: la recalcularé desde donde estés.', 5000);
    }
    setShowSteps(false);
    setSheetSmall(true);
    const err = await startNavigation(trip, to, toName, opts);
    if (err) Alert.alert('Navegación', err);
  };

  // ---------- Compartir ----------
  const share = async () => {
    if (!trip || !to) return;
    const f = (p: Pt) => p[0].toFixed(5) + ',' + p[1].toFixed(5);
    const params = new URLSearchParams();
    if (from) {
      params.set('de', f(from));
      params.set('dn', fromName);
    }
    params.set('a', f(to));
    params.set('an', toName || 'Destino');
    let text = `Mi ruta en moto hacia ${toName || 'mi destino'}: ${fmtD(trip.km)}, ${fmtT(trip.s)} aprox.`;
    if (me) text += `\nEstoy aquí: https://maps.google.com/?q=${f(me)}`;
    text += `\nDestino: https://maps.google.com/?q=${f(to)}`;
    text += `\nAbrir en la app: rutasmoto://ruta?${params.toString()}`;
    text += `\nVer en la web: ${WEB}?${params.toString()}`;
    try {
      await Share.share({ message: text });
    } catch {
      await Clipboard.setStringAsync(text);
      showToast('Ruta copiada. Pégala en WhatsApp.');
    }
  };

  // ---------- Mapa: líneas de la ruta ----------
  const routesGeo = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: trips
        .map((t, i) => ({
          type: 'Feature' as const,
          properties: { i, sel: i === sel ? 1 : 0 },
          geometry: { type: 'LineString' as const, coordinates: t.shape.map(toLngLat) },
        }))
        .sort((a, b) => a.properties.sel - b.properties.sel),
    }),
    [trips, sel],
  );

  const warnings = useMemo(() => {
    if (!trip) return [];
    const w: string[] = [];
    const rough = trip.man.filter((m) => m.rough).length;
    if (trip.hwy) w.push('Usa algún tramo de autopista');
    if (trip.toll) w.push('Tiene peaje');
    if (trip.ferry) w.push('Incluye gabarra');
    if (rough) w.push(rough + ' tramo(s) irregulares según el mapa');
    return w;
  }, [trip]);

  const initialView = useMemo(() => {
    return { center: ECUADOR_CENTER, zoom: 6.3 };
  }, []);

  if (!styleUri || !opts) {
    return (
      <View style={[s.fill, s.center, { backgroundColor: C.bg }]}>
        <ActivityIndicator color={C.acc} size="large" />
        <Text style={[s.mut, { marginTop: 12 }]}>Preparando el mapa…</Text>
      </View>
    );
  }

  return (
    <View style={[s.fill, { backgroundColor: '#2a2d31' }]}>
      <MapView
        ref={mapRef}
        style={s.fill}
        mapStyle={styleUri}
        attributionPosition={{ bottom: 8, left: 8 }}
        logo={false}
        compassPosition={{ top: insets.top + 150, right: 12 }}
        onPress={(e) => onMapPoint(e.nativeEvent.lngLat as [number, number], false)}
        onLongPress={(e) => onMapPoint(e.nativeEvent.lngLat as [number, number], true)}
        onDidFailLoadingMap={() => {
          if (styleUri !== REMOTE_STYLE) return;
          showToast('No pude cargar el mapa: sin conexión y sin mapa guardado. La ruta guardada sigue disponible.', 7000);
        }}
      >
        <Camera
          ref={camRef}
          initialViewState={initialView}
          maxZoom={19}
          trackUserLocation={nav.active ? 'course' : undefined}
        />
        <GeoJSONSource id="rutas" data={routesGeo} lineMetrics={false}>
          <Layer
            id="rt-alt"
            type="line"
            filter={['==', ['get', 'sel'], 0]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#8a9099', 'line-width': 5, 'line-opacity': 0.85 }}
          />
          <Layer
            id="rt-casing"
            type="line"
            filter={['==', ['get', 'sel'], 1]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#16181b', 'line-width': 10 }}
          />
          <Layer
            id="rt-main"
            type="line"
            filter={['==', ['get', 'sel'], 1]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': C.acc, 'line-width': 6 }}
          />
        </GeoJSONSource>
        {from && (
          <Marker id="desde" lngLat={toLngLat(from)}>
            <View style={[s.pin, { backgroundColor: C.ok }]} />
          </Marker>
        )}
        {to && (
          <Marker id="hasta" lngLat={toLngLat(to)}>
            <View style={[s.pin, { backgroundColor: C.bad }]} />
          </Marker>
        )}
        {!gpsDenied && <UserLocation heading accuracy />}
      </MapView>

      {/* ---------- Arriba: búsqueda o indicación de navegación ---------- */}
      <SafeAreaView edges={['top']} style={s.top} pointerEvents="box-none">
        {nav.active ? (
          <View style={[s.navBox, nav.off && { backgroundColor: C.bad }]}>
            <Text style={[s.navIcon, nav.off && { color: '#fff' }]}>{nav.off ? '⚠' : maneuverIcon(nav.ty)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[s.navDist, nav.off && { color: '#fff' }]}>
                {nav.waitingGPS ? 'Esperando GPS…' : nav.off ? 'Fuera de la ruta' : fmtD(nav.dist / 1000)}
              </Text>
              <Text style={[s.navIns, nav.off && { color: '#fff' }]} numberOfLines={3}>
                {nav.off ? nav.offMsg : nav.instr}
              </Text>
              {!!nav.next && !nav.off && (
                <Text style={s.navNext} numberOfLines={1}>
                  Luego: {nav.next}
                </Text>
              )}
            </View>
          </View>
        ) : (
          <View style={s.sbox}>
            <View style={[s.fld, field === 'from' && s.fldAct]}>
              <View style={[s.dot, { backgroundColor: C.ok }]} />
              <Text style={s.lbl}>Desde</Text>
              <TextInput
                style={s.input}
                value={qFrom}
                onChangeText={(t) => {
                  setQFrom(t);
                  if (!t) setResults(null);
                }}
                onFocus={() => setField('from')}
                placeholder={me ? 'Mi ubicación (GPS)' : gpsDenied ? 'Escribe el origen' : 'Mi ubicación (buscando GPS…)'}
                placeholderTextColor={C.mut}
                returnKeyType="search"
                onSubmitEditing={() => search('from')}
                autoCorrect={false}
              />
              <Pressable style={s.sm} onPress={useMyLocation} accessibilityLabel="Salir desde mi ubicación">
                <Text style={s.smT}>◎</Text>
              </Pressable>
            </View>
            <View style={[s.fld, s.fldLine, field === 'to' && s.fldAct]}>
              <View style={[s.dot, { backgroundColor: C.bad }]} />
              <Text style={s.lbl}>Hasta</Text>
              <TextInput
                style={s.input}
                value={qTo}
                onChangeText={(t) => {
                  setQTo(t);
                  if (!t) setResults(null);
                }}
                onFocus={() => {
                  setField('to');
                  if (!qTo && recents.length) setResults([]);
                }}
                placeholder="¿A dónde vas?"
                placeholderTextColor={C.mut}
                returnKeyType="search"
                onSubmitEditing={() => search('to')}
                autoCorrect={false}
              />
              <Pressable style={s.sm} onPress={() => search('to')} accessibilityLabel="Buscar">
                <Text style={s.smT}>⌕</Text>
              </Pressable>
            </View>
          </View>
        )}

        {results && !nav.active && (
          <ScrollView style={s.res} keyboardShouldPersistTaps="handled">
            {searching && (
              <View style={s.resRow}>
                <ActivityIndicator color={C.acc} />
              </View>
            )}
            {!!searchMsg && <Text style={[s.mut, s.resRow]}>{searchMsg}</Text>}
            {results.length > 0 && (
              <Text style={[s.mut, s.resRow]}>Elige {field === 'from' ? 'desde dónde sales' : 'a dónde vas'}:</Text>
            )}
            {results.map((r, i) => (
              <Pressable key={i} style={s.resRow} onPress={() => pick(r, field)}>
                <Text style={s.b}>{r.name}</Text>
                <Text style={s.small} numberOfLines={2}>
                  {r.detail}
                </Text>
              </Pressable>
            ))}
            {!results.length && !searching && !searchMsg && recents.length > 0 && (
              <>
                <Text style={[s.mut, s.resRow]}>Recientes (funcionan sin internet):</Text>
                {recents.map((r, i) => (
                  <Pressable key={'r' + i} style={s.resRow} onPress={() => pick(r, field)}>
                    <Text style={s.b}>🕘 {r.name}</Text>
                  </Pressable>
                ))}
              </>
            )}
            <Pressable style={[s.resRow, { alignItems: 'center' }]} onPress={() => setResults(null)}>
              <Text style={s.mut}>Cerrar</Text>
            </Pressable>
          </ScrollView>
        )}
      </SafeAreaView>

      {/* ---------- Botones flotantes ---------- */}
      <View style={[s.fabs, { bottom: (sheetSmall || !trip ? 150 : 330) + insets.bottom }]} pointerEvents="box-none">
        {!nav.active && (
          <Pressable style={s.fab} onPress={() => setOfflineOpen(true)} accessibilityLabel="Mapas sin internet">
            <Text style={s.fabT}>⤓</Text>
          </Pressable>
        )}
        <Pressable
          style={s.fab}
          accessibilityLabel="Centrar en mi ubicación"
          onPress={() => {
            if (me) camRef.current?.flyTo({ center: toLngLat(me), zoom: 15, duration: 700 });
            else showToast(gpsDenied ? 'Activa la ubicación en Ajustes > Privacidad > Localización.' : 'Buscando GPS…');
          }}
        >
          <Text style={s.fabT}>◎</Text>
        </Pressable>
      </View>

      {/* ---------- Hoja inferior ---------- */}
      <View style={[s.sheet, { paddingBottom: insets.bottom + 10, maxHeight: sheetSmall ? 230 : '58%' }]}>
        <Pressable style={s.gripArea} onPress={() => setSheetSmall(!sheetSmall)} accessibilityLabel="Agrandar o achicar">
          <View style={s.grip} />
        </Pressable>
        {nav.active ? (
          <View>
            <Text style={s.h1}>
              {fmtD(nav.remainingKm)} · {fmtT(nav.remainingS)}
            </Text>
            <Text style={s.mut}>
              Hacia {toName || 'tu destino'}
              {nav.speedKmh != null ? ` · ${Math.round(nav.speedKmh)} km/h` : ''}
            </Text>
            <View style={s.row}>
              <Btn label="■ Detener" onPress={go} primary flex />
              <Btn label={opts.voice ? '🔊 Voz' : '🔇 Sin voz'} onPress={() => setOpt('voice', !opts.voice)} />
            </View>
          </View>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={s.h1} numberOfLines={1}>
              {toName || 'Rutas en moto'}
            </Text>
            {routing ? (
              <View style={[s.row, { marginTop: 4 }]}>
                <ActivityIndicator color={C.acc} />
                <Text style={s.mut}> Calculando la ruta para moto…</Text>
              </View>
            ) : trip ? (
              <Text style={s.mut}>
                {fmtD(trip.km)} · {fmtT(trip.s)} aprox. en moto
              </Text>
            ) : (
              <Text style={s.mut}>{msg}</Text>
            )}
            {!!msg && trip && !routing && <Text style={[s.mut, { color: C.bad }]}>{msg}</Text>}
            {!!savedNote && <Text style={s.note}>{savedNote}</Text>}

            {trips.length > 1 && (
              <View style={s.row}>
                {trips.map((t, i) => (
                  <Pressable key={i} onPress={() => setSel(i)} style={[s.alt, i === sel && s.altOn]}>
                    <Text style={s.b}>{fmtT(t.s)}</Text>
                    <Text style={s.small}>
                      {fmtD(t.km)} · {i ? 'alternativa ' + i : 'recomendada'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {trip && (
              <View style={s.row}>
                <Btn label="▶ Iniciar" onPress={go} primary flex />
                <Btn label="Compartir" onPress={share} />
                <Btn label="✕" onPress={clearAll} />
              </View>
            )}

            {!sheetSmall && (
              <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
                  <Chip label="Evitar autopistas" on={opts.avoidHighways} set={(v) => setOpt('avoidHighways', v)} />
                  <Chip label="Evitar tierra" on={opts.avoidDirt} set={(v) => setOpt('avoidDirt', v)} />
                  <Chip label="Evitar peajes" on={opts.avoidTolls} set={(v) => setOpt('avoidTolls', v)} />
                  <Chip label="Evitar gabarras" on={opts.avoidFerry} set={(v) => setOpt('avoidFerry', v)} />
                  <Chip label="Voz" on={opts.voice} set={(v) => setOpt('voice', v)} />
                </ScrollView>

                {trip && (
                  <>
                    <View style={s.tags}>
                      {warnings.length ? (
                        warnings.map((w) => <Tag key={w} t={w} warn />)
                      ) : (
                        <Tag t="Sin autopistas, peajes ni tramos irregulares según el mapa" />
                      )}
                    </View>
                    <Pressable onPress={() => setShowSteps(!showSteps)} style={s.linkBtn}>
                      <Text style={s.link}>
                        {showSteps ? 'Ocultar indicaciones' : `Ver indicaciones giro a giro (${trip.man.length})`}
                      </Text>
                    </Pressable>
                    {showSteps &&
                      trip.man.map((m, i) => (
                        <View key={i} style={s.step}>
                          <Text style={s.stepN}>{maneuverIcon(m.ty)}</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={s.ink}>{m.t}</Text>
                            {!!m.st && <Text style={s.small}>{m.st}</Text>}
                            {(m.rough || m.toll || m.gate || m.ferry || m.hwy) && (
                              <View style={s.tags}>
                                {m.rough && <Tag t="Vía irregular según el mapa" warn />}
                                {m.toll && <Tag t="Peaje" warn />}
                                {m.gate && <Tag t="Portón" warn />}
                                {m.ferry && <Tag t="Gabarra" warn />}
                                {m.hwy && <Tag t="Autopista" />}
                              </View>
                            )}
                          </View>
                          <Text style={s.small}>{m.km ? fmtD(m.km) : ''}</Text>
                        </View>
                      ))}
                  </>
                )}
              </>
            )}
          </ScrollView>
        )}
      </View>

      {!!toast && (
        <View style={[s.toast, { bottom: 250 + insets.bottom }]} pointerEvents="none">
          <Text style={s.ink}>{toast}</Text>
        </View>
      )}

      <OfflineSheet
        open={offlineOpen}
        onClose={() => setOfflineOpen(false)}
        styleUri={styleUri}
        setStyleUri={setStyleUri}
        here={me}
        getCenter={async () => {
          const c = await mapRef.current?.getCenter();
          return c ? ([c[1], c[0]] as Pt) : null;
        }}
        trip={trip}
        tripName={toName}
      />
    </View>
  );
}

// ---------- Pantalla de mapas sin internet ----------
function OfflineSheet(props: {
  open: boolean;
  onClose: () => void;
  styleUri: string;
  setStyleUri: (u: string) => void;
  here: Pt | null;
  getCenter: () => Promise<Pt | null>;
  trip?: Trip;
  tripName: string;
}) {
  const [groups, setGroups] = useState<Offline.Group[]>([]);
  const [busy, setBusy] = useState<{ name: string; frac: number; mb: number } | null>(null);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setGroups(await Offline.listGroups());
    } catch {}
  }, []);
  useEffect(() => {
    if (props.open) refresh();
  }, [props.open, refresh]);

  const run = async (plan: Offline.Plan) => {
    if (busy) return;
    setErr('');
    setBusy({ name: plan.name, frac: 0, mb: 0 });
    try {
      let uri = props.styleUri;
      if (uri.startsWith('http')) {
        uri = await renewStyle(); // primera vez: fijar la versión del mapa antes de descargar
        props.setStyleUri(uri);
      }
      await Offline.download(plan, uri, (frac, mb) => setBusy({ name: plan.name, frac, mb }));
    } catch (e: any) {
      setErr('No se completó la descarga (' + (e?.message || e) + '). Revisa la señal y vuelve a intentarlo.');
    }
    setBusy(null);
    refresh();
  };

  const ask = (plan: Offline.Plan) => {
    Alert.alert(
      'Descargar mapa',
      `${plan.name}\nTamaño aproximado: ${Offline.estimateMB(plan.tiles)} MB. Conviene hacerlo con wifi.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Descargar', onPress: () => run(plan) },
      ],
    );
  };

  const zone = async () => {
    const c = props.here || (await props.getCenter());
    if (!c) return;
    ask(Offline.planZone(c, props.here ? 'Zona donde estoy (15 km)' : 'Zona del mapa (15 km)'));
  };

  const ec = Offline.planEcuador();
  return (
    <Modal visible={props.open} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <View style={[s.fill, { backgroundColor: C.bg, padding: 18 }]}>
        <View style={[s.row, { justifyContent: 'space-between', marginTop: 0 }]}>
          <Text style={s.h1}>Mapas sin internet</Text>
          <Btn label="Listo" onPress={props.onClose} />
        </View>
        <Text style={[s.mut, { marginTop: 6 }]}>
          Sin señal funcionan: el mapa descargado, tu GPS, la ruta ya calculada y la voz. Buscar lugares y calcular una ruta
          nueva necesitan internet, así que calcula tu ruta y descárgala antes de salir.
        </Text>

        <ScrollView style={{ marginTop: 14 }}>
          <Btn
            label={`Ecuador completo, vista general (≈${Offline.estimateMB(ec.tiles)} MB)`}
            onPress={() => ask(ec)}
            disabled={!!busy}
          />
          <Text style={s.small}>Carreteras principales y ciudades de todo el país. Para el detalle de calles usa las opciones de abajo.</Text>
          <View style={{ height: 10 }} />
          <Btn
            label={props.trip ? `Mi ruta a ${props.tripName || 'destino'} con detalle` : 'Mi ruta (calcula una ruta primero)'}
            onPress={() => props.trip && ask(Offline.planRoute(props.trip.shape, 'Ruta a ' + (props.tripName || 'destino')))}
            disabled={!!busy || !props.trip}
            primary
          />
          <Text style={s.small}>Todas las calles en una franja de unos 2 km alrededor de la ruta.</Text>
          <View style={{ height: 10 }} />
          <Btn label="Zona donde estoy, 15 km a la redonda, con detalle" onPress={zone} disabled={!!busy} />
          <Text style={s.small}>Útil para tu ciudad. Si no hay GPS, usa el centro del mapa.</Text>

          {busy && (
            <View style={s.card}>
              <Text style={s.ink}>Descargando: {busy.name}</Text>
              <View style={s.bar}>
                <View style={[s.barIn, { width: `${Math.round(busy.frac * 100)}%` }]} />
              </View>
              <Text style={s.small}>
                {Math.round(busy.frac * 100)}% · {busy.mb.toFixed(1)} MB. Deja la app abierta hasta terminar.
              </Text>
            </View>
          )}
          {!!err && <Text style={[s.small, { color: C.bad, marginTop: 8 }]}>{err}</Text>}

          <Text style={[s.b, { marginTop: 20 }]}>Guardados en el celular</Text>
          {!groups.length && <Text style={s.small}>Todavía no hay mapas descargados.</Text>}
          {groups.map((g) => (
            <View key={g.id} style={[s.card, s.row, { marginTop: 8 }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.ink}>
                  {g.complete ? '✓ ' : '… '}
                  {g.name}
                </Text>
                <Text style={s.small}>
                  {g.mb.toFixed(1)} MB{g.at ? ' · ' + new Date(g.at).toLocaleDateString('es-EC') : ''}
                  {g.complete ? '' : ' · incompleto'}
                </Text>
              </View>
              <Btn
                label="Borrar"
                onPress={() =>
                  Alert.alert('Borrar mapa', g.name, [
                    { text: 'Cancelar', style: 'cancel' },
                    {
                      text: 'Borrar',
                      style: 'destructive',
                      onPress: async () => {
                        await Offline.deleteGroup(g);
                        refresh();
                      },
                    },
                  ])
                }
              />
            </View>
          ))}
          <View style={{ height: 40 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ---------- Piezas pequeñas ----------
function Btn(p: { label: string; onPress: () => void; primary?: boolean; flex?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={p.onPress}
      disabled={p.disabled}
      style={({ pressed }) => [
        s.btn,
        p.primary && { backgroundColor: C.acc },
        p.flex && { flex: 1 },
        (pressed || p.disabled) && { opacity: p.disabled ? 0.45 : 0.75 },
      ]}
    >
      <Text style={[s.btnT, p.primary && { color: C.bg, fontWeight: '700' }]}>{p.label}</Text>
    </Pressable>
  );
}

function Chip(p: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <View style={s.chip}>
      <Switch
        value={p.on}
        onValueChange={p.set}
        trackColor={{ true: C.acc, false: C.line }}
        style={{ transform: [{ scale: 0.75 }] }}
      />
      <Text style={s.chipT}>{p.label}</Text>
    </View>
  );
}

function Tag(p: { t: string; warn?: boolean }) {
  return (
    <View style={[s.tag, p.warn && { backgroundColor: '#5a3b12' }]}>
      <Text style={[s.tagT, p.warn && { color: '#ffd58a' }]}>{p.t}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  ink: { color: C.ink, fontSize: 15 },
  b: { color: C.ink, fontSize: 15, fontWeight: '600' },
  mut: { color: C.mut, fontSize: 14 },
  small: { color: C.mut, fontSize: 13, marginTop: 2 },
  note: { color: C.ok, fontSize: 13, marginTop: 4 },
  h1: { color: C.ink, fontSize: 20, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 10, paddingTop: 6 },
  sbox: {
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 6,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  fld: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, borderRadius: 10 },
  fldLine: { borderTopWidth: 1, borderTopColor: C.line },
  fldAct: { backgroundColor: '#ffffff0d' },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#fff', marginLeft: 8 },
  lbl: { color: C.mut, fontSize: 13, width: 46 },
  input: { flex: 1, color: C.ink, fontSize: 16, minHeight: 44 },
  sm: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  smT: { color: C.ink, fontSize: 22 },
  res: { backgroundColor: C.card, borderRadius: 14, marginTop: 6, maxHeight: 360 },
  resRow: { paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line },
  navBox: {
    backgroundColor: C.acc,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  navIcon: { fontSize: 40, color: C.bg, width: 48, textAlign: 'center' },
  navDist: { fontSize: 28, fontWeight: '800', color: C.bg },
  navIns: { fontSize: 17, fontWeight: '600', color: C.bg },
  navNext: { fontSize: 14, color: '#16181bbb', marginTop: 2 },
  fabs: { position: 'absolute', right: 10, gap: 8 },
  fab: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 8,
  },
  fabT: { color: C.ink, fontSize: 24 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: C.bg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 16,
  },
  gripArea: { alignItems: 'center', paddingVertical: 8 },
  grip: { width: 44, height: 5, borderRadius: 3, backgroundColor: C.line },
  alt: { backgroundColor: C.card, borderRadius: 12, padding: 8, borderWidth: 2, borderColor: 'transparent', minWidth: 100 },
  altOn: { borderColor: C.acc },
  btn: {
    minHeight: 46,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnT: { color: C.ink, fontSize: 16 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderColor: C.line,
    borderWidth: 1,
    borderRadius: 20,
    paddingRight: 12,
    marginRight: 8,
    height: 42,
  },
  chipT: { color: C.ink, fontSize: 14 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  tag: { backgroundColor: C.line, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  tagT: { color: C.ink, fontSize: 12 },
  linkBtn: { paddingVertical: 12 },
  link: { color: C.acc, fontSize: 15, fontWeight: '600' },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line },
  stepN: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.card,
    color: C.ink,
    textAlign: 'center',
    lineHeight: 30,
    fontSize: 16,
    overflow: 'hidden',
  },
  pin: { width: 22, height: 22, borderRadius: 11, borderWidth: 3, borderColor: '#fff' },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: C.line,
  },
  card: { backgroundColor: C.card, borderRadius: 12, padding: 12, marginTop: 12 },
  bar: { height: 8, backgroundColor: C.line, borderRadius: 4, marginTop: 8, overflow: 'hidden' },
  barIn: { height: 8, backgroundColor: C.acc },
});
