# Rutas en moto: app para iPhone

App nativa hecha con Expo (React Native). Se compila en la nube (EAS), así que
**no hace falta una Mac**: todo se hace desde Windows.

## Qué hace

- Mapa (OpenFreeMap) con tu ubicación GPS.
- Campos **Desde** y **Hasta** con búsqueda de lugares (Nominatim) y lugares recientes.
  Tocar el mapa fija el destino; mantener presionado lo cambia.
- Ruta para moto (Valhalla, perfil motocicleta) con opciones: evitar autopistas,
  tierra, peajes y gabarras. Hasta 3 rutas alternativas y avisos de tramos irregulares.
- Navegación giro a giro con **voz en español**, también con la pantalla apagada o
  con otra app abierta (GPS en segundo plano). Recalcula si te sales de la ruta.
- **Mapas sin internet** (botón ⤓): Ecuador completo en vista general, tu ruta con
  detalle de calles, o 15 km alrededor de donde estás.
- **Compartir** la ruta por WhatsApp: enlace de Google Maps, enlace para abrir en
  la app (`rutasmoto://`) y enlace a la versión web.

Sin internet funcionan: el mapa descargado, el GPS, la última ruta calculada y la
voz. Buscar lugares y calcular rutas nuevas necesitan internet.

## Cómo instalarla en tu iPhone (desde Windows)

Necesitas una sola vez:

1. **Cuenta de Apple Developer** (99 USD al año): https://developer.apple.com/programs/enroll/
   Entra con tu Apple ID y elige "Individual". La aprobación puede tardar hasta 48 horas.
2. **Cuenta de Expo** (gratis): https://expo.dev/signup
3. **Node.js LTS** para Windows: https://nodejs.org (instalador, todo "Siguiente").
4. **Git** para Windows: https://git-scm.com/download/win

Luego, en **PowerShell**:

```powershell
git clone https://github.com/GrraRuhe/rutas-moto.git
cd rutas-moto\app
npm install
npx eas-cli@latest login
npm run iphone
```

`npm run iphone` compila la app en la nube y la sube a TestFlight. Te hará
algunas preguntas la primera vez; responde así:

- "Create an EAS project?" → **Yes**
- "Do you want to log in to your Apple account?" → **Yes** (tu Apple ID de desarrollador; te llegará un código al iPhone)
- "Generate a new Apple Distribution Certificate / Provisioning Profile?" → **Yes**
- Si pregunta por el "bundle identifier", deja `ec.rutasmoto.app`.

La compilación tarda unos 15 a 30 minutos. Al terminar se envía sola a App Store Connect.

En el iPhone:

1. Instala **TestFlight** desde el App Store.
2. Entra a https://appstoreconnect.apple.com → **Apps** → **Rutas en moto** → **TestFlight**
   → **Pruebas internas** → crea un grupo y agrégate con tu correo.
3. Abre la invitación en el iPhone (o la app TestFlight) y toca **Instalar**.

Para instalar una versión nueva después de cambios: `git pull` y otra vez `npm run iphone`.

## Primer uso

- Permite la ubicación **"Al usar la app"**. Con eso la guía sigue con la pantalla
  apagada (verás la barra azul arriba).
- Antes de salir a zonas sin señal: calcula la ruta y toca ⤓ → **Mi ruta con detalle** (mejor con wifi).

## Para programadores

```bash
npm install
npx tsc --noEmit                      # revisar tipos
npx expo export --platform ios        # comprobar que el código compila
```

No funciona en Expo Go (usa MapLibre nativo): hay que compilar con EAS.

- `App.tsx`: pantalla principal y pantalla de mapas sin internet.
- `src/api.ts`: rutas Valhalla y búsqueda Nominatim.
- `src/nav.ts`: navegación, voz y GPS en segundo plano.
- `src/offline.ts`: descargas de mapas.
- `src/mapStyle.ts`: copia local del estilo del mapa con la versión de teselas fijada,
  para que los mapas descargados sigan sirviendo cuando OpenFreeMap publique una versión nueva.
