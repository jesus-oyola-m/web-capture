# Web-Capture — Native MP4 Recorder & WebRTC HD Screen Share

Herramienta web para grabar pantalla, pestañas o webcam directamente en **MP4 compatible con WhatsApp** y compartir pantalla en tiempo real por **WebRTC en 1080p + Audio Estéreo Opus** mediante un enlace privado cifrado.

## Características principales

### 1. Grabación nativa en MP4 compatible con WhatsApp (WebCodecs + Mediabunny)
- Graba directamente a **MP4 monolítico con FastStart (`moov` al inicio)**, video **H.264 (Main / Constrained Baseline, sin B-frames)** y audio **AAC-LC**, compatible con **WhatsApp (Web, Android e iOS)**, QuickTime, Discord y editores de video.
- En navegadores Linux donde WebCodecs no incluye codificador AAC nativo, carga automáticamente bajo demanda `@mediabunny/aac-encoder`.
- Exportación 100% local en el navegador (sin backend):
  - **MP4 (WhatsApp / Universal)** — descarga instantánea al terminar de grabar.
  - **MP4 Compacto (<15 MB)** — optimización automática a 720p para clips largos.
  - **WebM** — contenedor seekable con duración válida.
  - **MP3** — extracción de solo audio (192 kbps).

### 2. Compartir Pantalla en Vivo por WebRTC (Enlace privado cifrado)
- Genera un enlace privado `/watch/<roomId>#<clave>` con cifrado extremo a extremo AES-256-GCM en la señalización (la clave después del `#` nunca sale del navegador).
- Optimizado para transmisiones HD a larga distancia sin pixelación:
  - **Presets en vivo**: `HD 1080p30 (hasta 10 Mbps)`, `Ultra 1080p60 (15 Mbps)`, `Balanceado HD (5.5 Mbps)` y `Fluido 720p (3.5 Mbps)`.
  - **Audio Estéreo Hi-Fi**: Opus 48 kHz estéreo a 256 kbps (`stereo=1`, FEC activado, sin filtros de voz).
  - **Buffer anti-cortes (`jitterBufferTarget`)**: 300 ms por defecto (ajustable a 80 ms / 300 ms / 500 ms) para absorber jitter de red sin degradar la nitidez.
  - **Telemetría en vivo + Chat/Reacciones P2P**: resolución, FPS, bitrate, codec activo, latencia, pérdida de paquetes y ruta (`P2P Directo` o `TURN Relay`).

## Desarrollo local

```bash
pnpm install
pnpm --filter web-app dev
```

## Variables de entorno opcionales (`apps/web-app/.env`)

```env
# Opcional: solo si despliegas apps/back para autenticación
# VITE_BACK_HOST=https://tu-backend.example.com/api/

# Opcional: servidor TURN para redes con CGNAT estricto (ej. Cloudflare Calls o Metered)
# VITE_TURN_URL=turn:global.relay.metered.ca:80,turns:global.relay.metered.ca:443
# VITE_TURN_USERNAME=tu_usuario
# VITE_TURN_CREDENTIAL=tu_password
```
