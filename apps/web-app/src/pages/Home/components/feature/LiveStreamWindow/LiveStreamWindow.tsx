import { Button, Input, Select, TextField, Window } from '@/components/ui'
import { type LiveStreamWindowData } from '@/models'
import { toast } from '@/utils/others'
import {
  buildWatchUrl,
  CinemaHostSession,
  fetchManagedTurnServers,
  generateRoomCredentials,
  loadCustomTurnConfig,
  loadTurnAccessPin,
  saveCustomTurnConfig,
  saveTurnAccessPin,
  STREAM_QUALITY_PRESETS,
  type CinemaChatEvent,
  type CustomTurnConfig,
  type HostViewerInfo,
  type PreferredVideoCodec,
  type SignalingStatus,
  type StreamQualityPresetId,
  type StreamTelemetry
} from '@/utils/webrtc'
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  ReloadIcon,
  StopIcon,
  VideoIcon
} from '@radix-ui/react-icons'
import { useEffect, useRef, useState } from 'react'

interface LiveStreamWindowProps {
  windowData: LiveStreamWindowData
}

const getCinemaDisplayConstraints = (presetId: StreamQualityPresetId): DisplayMediaStreamOptions => {
  const preset = STREAM_QUALITY_PRESETS[presetId]
  const targetHeight = preset.targetHeight
  const targetWidth = Math.round((targetHeight * 16) / 9)

  return {
    video: {
      width: { ideal: targetWidth, max: Math.max(targetWidth, 1920) },
      height: { ideal: targetHeight, max: Math.max(targetHeight, 1080) },
      frameRate: { ideal: preset.maxFramerate, max: 60 },
      displaySurface: 'browser'
    },
    audio: {
      sampleRate: 48000,
      channelCount: 2,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    },
    // @ts-expect-error Chromium display capture hints for stereo audio without muting local speakers
    systemAudio: 'include',
    monitorTypeSurfaces: 'include',
    suppressLocalAudioPlayback: false
  }
}

export const LiveStreamWindow: React.FC<LiveStreamWindowProps> = ({ windowData }) => {
  const [isLive, setIsLive] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [presetId, setPresetId] = useState<StreamQualityPresetId>('mobile-600p')
  const [preferredCodec, setPreferredCodec] = useState<PreferredVideoCodec>('auto')
  const [shareUrl, setShareUrl] = useState('')
  const [hasAudioTrack, setHasAudioTrack] = useState(true)
  const [signalingStatus, setSignalingStatus] = useState<SignalingStatus>('disconnected')
  const [connectedBrokers, setConnectedBrokers] = useState(0)
  const [viewers, setViewers] = useState<HostViewerInfo[]>([])
  const [telemetry, setTelemetry] = useState<StreamTelemetry | null>(null)
  const [events, setEvents] = useState<CinemaChatEvent[]>([])
  const [chatInput, setChatInput] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [copyAnnouncement, setCopyAnnouncement] = useState('')

  const initialTurn = loadCustomTurnConfig()
  const [turnUrls, setTurnUrls] = useState(initialTurn?.urls ?? '')
  const [turnUser, setTurnUser] = useState(initialTurn?.username ?? '')
  const [turnPass, setTurnPass] = useState(initialTurn?.credential ?? '')
  const [turnPin, setTurnPin] = useState(() => loadTurnAccessPin())
  const [managedTurnProvider, setManagedTurnProvider] = useState<string>('none')
  const [managedTurnRequiresPin, setManagedTurnRequiresPin] = useState(false)
  const [managedTurnProtected, setManagedTurnProtected] = useState(false)
  const [isCheckingTurnPin, setIsCheckingTurnPin] = useState(false)

  const sessionRef = useRef<CinemaHostSession | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const previewVideoRef = useRef<HTMLVideoElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastCopyMsgRef = useRef('')

  const stopBroadcast = async () => {
    const session = sessionRef.current
    sessionRef.current = null
    if (session != null) {
      await session.stop()
    }

    if (streamRef.current != null) {
      streamRef.current.getTracks().forEach((t) => { t.stop() })
      streamRef.current = null
    }

    if (previewVideoRef.current != null) {
      previewVideoRef.current.srcObject = null
    }

    setIsLive(false)
    setShareUrl('')
    setViewers([])
    setTelemetry(null)
    setSignalingStatus('disconnected')
    setConnectedBrokers(0)
  }

  useEffect(() => {
    let active = true
    void fetchManagedTurnServers().then((res) => {
      if (!active) return
      setManagedTurnRequiresPin(res.requiresPin)
      setManagedTurnProtected(res.protected)
      setManagedTurnProvider(res.iceServers.length > 0 ? res.provider : 'none')
    })
    return () => {
      active = false
      if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)
      void stopBroadcast()
    }
  }, [])

  useEffect(() => {
    if (isLive && previewVideoRef.current != null && streamRef.current != null) {
      previewVideoRef.current.srcObject = streamRef.current
    }
  }, [isLive])

  const startBroadcast = async () => {
    if (isStarting || isLive) return
    setIsStarting(true)

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia(getCinemaDisplayConstraints(presetId))
      const videoTrack = stream.getVideoTracks()[0]
      if (videoTrack == null) {
        throw new Error('No se capturó pista de video')
      }

      const audioTracks = stream.getAudioTracks()
      setHasAudioTrack(audioTracks.length > 0)

      const { roomId, secretKey } = generateRoomCredentials()
      const url = buildWatchUrl(roomId, secretKey)

      const customTurn: CustomTurnConfig | null = turnUrls.trim() !== ''
        ? { urls: turnUrls.trim(), username: turnUser.trim(), credential: turnPass.trim() }
        : null

      const session = new CinemaHostSession({
        roomId,
        secretKey,
        stream,
        presetId,
        preferredCodec,
        customTurn,
        callbacks: {
          onSignalingStatus: (status, count) => {
            setSignalingStatus(status)
            setConnectedBrokers(count)
          },
          onViewersChange: (list) => {
            setViewers(list)
          },
          onHostTelemetry: (stats) => {
            setTelemetry(stats)
          },
          onPresetChange: (nextPreset) => {
            setPresetId(nextPreset)
            toast.message(`Calidad ajustada a ${STREAM_QUALITY_PRESETS[nextPreset].shortLabel}`, 'info')
          },
          onCinemaEvent: (ev) => {
            setEvents((prev) => [...prev.slice(-19), ev])
            if (ev.kind === 'alert') {
              toast.message(`Viewer: ${ev.text}`, 'info')
            }
          }
        }
      })

      videoTrack.addEventListener('ended', () => {
        void stopBroadcast()
      }, { once: true })

      streamRef.current = stream
      sessionRef.current = session
      setShareUrl(url)
      setEvents([])
      setIsLive(true)
      session.start()

      toast.message(
        audioTracks.length > 0
          ? 'Sala lista en HD + Audio Estéreo. ¡Comparte el enlace!'
          : 'Sala lista (sin audio). Activa "Compartir audio" si deseas enviar sonido.',
        audioTracks.length > 0 ? 'success' : 'info'
      )
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        toast.message('Captura cancelada', 'info')
      } else {
        toast.message('No se pudo iniciar la transmisión de pantalla', 'error')
      }
    } finally {
      setIsStarting(false)
    }
  }

  const handleSwapScreen = async () => {
    if (!isLive || sessionRef.current == null) return
    try {
      const newStream = await navigator.mediaDevices.getDisplayMedia(getCinemaDisplayConstraints(presetId))
      const oldStream = streamRef.current
      streamRef.current = newStream
      setHasAudioTrack(newStream.getAudioTracks().length > 0)

      await sessionRef.current.replaceStream(newStream)

      if (previewVideoRef.current != null) {
        previewVideoRef.current.srcObject = newStream
      }

      const newVideoTrack = newStream.getVideoTracks()[0]
      newVideoTrack?.addEventListener('ended', () => {
        void stopBroadcast()
      }, { once: true })

      oldStream?.getTracks().forEach((t) => { t.stop() })
      toast.message('Fuente de pantalla actualizada sin cortar el enlace', 'success')
    } catch {
      // User cancelled picker
    }
  }

  const handlePresetChange = (value: string) => {
    const nextPreset = value as StreamQualityPresetId
    setPresetId(nextPreset)
    if (isLive && sessionRef.current != null) {
      void sessionRef.current.updatePreset(nextPreset)
      toast.message(`Calidad cambiada a ${STREAM_QUALITY_PRESETS[nextPreset].shortLabel}`, 'success')
    }
  }

  const handleCopyLink = async () => {
    if (shareUrl === '') return
    if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)

    let copied = false
    try {
      await navigator.clipboard.writeText(shareUrl)
      copied = true
    } catch {
      try {
        const previousFocus = document.activeElement as HTMLElement | null
        const field = document.createElement('textarea')
        field.value = shareUrl
        field.setAttribute('readonly', '')
        field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0'
        document.body.append(field)
        field.select()
        copied = document.execCommand('copy')
        field.remove()
        previousFocus?.focus({ preventScroll: true })
      } catch {
        copied = false
      }
    }

    setCopyState(copied ? 'copied' : 'failed')
    let msg = copied ? 'Enlace copiado' : 'No se pudo copiar'
    if (msg === lastCopyMsgRef.current) msg += '\u00A0'
    lastCopyMsgRef.current = msg
    setCopyAnnouncement(msg)

    copyTimerRef.current = setTimeout(() => {
      setCopyState('idle')
      setCopyAnnouncement('')
    }, 2200)
  }

  const handleSendChat = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmed = chatInput.trim()
    if (trimmed === '' || sessionRef.current == null) return
    const sent = sessionRef.current.sendCinemaEvent('chat', trimmed)
    setEvents((prev) => [...prev.slice(-19), sent])
    setChatInput('')
  }

  const handleSaveTurn = () => {
    if (turnUrls.trim() === '') {
      saveCustomTurnConfig(null)
      toast.message('TURN personalizado eliminado (usando STUN P2P)', 'info')
      return
    }
    saveCustomTurnConfig({
      urls: turnUrls.trim(),
      username: turnUser.trim(),
      credential: turnPass.trim()
    })
    toast.message('Configuración TURN guardada para próximas sesiones', 'success')
  }

  const handleSaveTurnPin = async () => {
    setIsCheckingTurnPin(true)
    try {
      saveTurnAccessPin(turnPin)
      const res = await fetchManagedTurnServers({ forceRefresh: true, pin: turnPin })
      setManagedTurnRequiresPin(res.requiresPin)
      setManagedTurnProtected(res.protected)
      setManagedTurnProvider(res.iceServers.length > 0 ? res.provider : 'none')

      if (res.iceServers.length > 0) {
        toast.message(
          `PIN verificado · TURN privado (${res.provider}) listo para tus salas`,
          'success'
        )
      } else if (res.requiresPin) {
        toast.message('PIN incorrecto. Verifica TURN_ACCESS_PIN en Vercel.', 'error')
      } else if (res.provider === 'error' || res.error != null) {
        toast.message(
          `PIN válido, pero falló la llave TURN: ${res.error ?? 'revisa KEY_ID y API_TOKEN en Vercel'}`,
          'error'
        )
      } else {
        toast.message('PIN guardado (aún no hay proveedor TURN configurado en Vercel)', 'info')
      }
    } finally {
      setIsCheckingTurnPin(false)
    }
  }

  const connectedViewers = viewers.filter((v) => v.state === 'connected').length
  const primaryStats = viewers.find((v) => v.telemetry != null)?.telemetry ?? telemetry
  const whatsappShareHref = shareUrl !== ''
    ? `https://wa.me/?text=${encodeURIComponent(`Únete a mi transmisión de pantalla en HD 🎥 ${shareUrl}`)}`
    : '#'

  return (
    <Window
      {...{ windowData }}
      rndconfig={{
        minWidth: 380,
        maxWidth: 520,
        minHeight: 340,
        enableResizing: true,
        lockAspectRatio: false,
        default: {
          x: 24,
          y: 72,
          width: 450,
          height: 540
        }
      }}
    >
      <Window.Header
        {...{ windowData }}
        icon={
          <GlobeIcon
            className={[
              'text-base',
              isLive ? 'text-rose-400 animate-pulse-fast' : 'text-sky-400'
            ].join(' ')}
          />
        }
        rightNode={
          isLive
            ? (
              <span className='inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[0.65rem] font-semibold text-rose-300'>
                <span className='size-1.5 rounded-full bg-rose-400 animate-pulse' />
                LIVE · {connectedViewers}
              </span>
              )
            : null
        }
      />
      <Window.Content className='!p-3.5 overflow-y-auto max-h-[78vh]'>
        <div className='flex flex-col gap-3.5'>
          {/* Preset & Codec controls */}
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
            <TextField>
              <TextField.Label className='text-xs text-neutral-300'>
                Calidad de transmisión
              </TextField.Label>
              <Select
                value={presetId}
                onValueChange={handlePresetChange}
                triggerContent={<Select.TriggerContent />}
              >
                <Select.Group>
                  <Select.GroupLabel>Presets WebRTC</Select.GroupLabel>
                  {Object.values(STREAM_QUALITY_PRESETS).map((preset) => (
                    <Select.Item key={preset.id} value={preset.id}>
                      {preset.shortLabel}
                    </Select.Item>
                  ))}
                </Select.Group>
              </Select>
            </TextField>

            <TextField>
              <TextField.Label className='text-xs text-neutral-300'>
                Codec de video
              </TextField.Label>
              <Select
                value={preferredCodec}
                disabled={isLive}
                onValueChange={(v) => { setPreferredCodec(v as PreferredVideoCodec) }}
                triggerContent={<Select.TriggerContent />}
              >
                <Select.Group>
                  <Select.GroupLabel>Prioridad Codec</Select.GroupLabel>
                  <Select.Item value='auto'>Auto (H.264 fluido → VP9)</Select.Item>
                  <Select.Item value='h264'>H.264 (Más fluido / Celular)</Select.Item>
                  <Select.Item value='vp9'>VP9 (Más compresión / más CPU)</Select.Item>
                  <Select.Item value='av1'>AV1 (Experimental)</Select.Item>
                </Select.Group>
              </Select>
            </TextField>
          </div>

          <p className='text-xs text-neutral-400 leading-relaxed'>
            {STREAM_QUALITY_PRESETS[presetId].description} · Audio Opus Estéreo 256 kbps.
          </p>

          {!isLive
            ? (
              <Button
                type='button'
                size='xl'
                disabled={isStarting}
                onClick={() => { void startBroadcast() }}
                className='flex items-center justify-center gap-2 bg-rose-600/25 hover:bg-rose-600/40 border-rose-500/50 text-rose-100 font-semibold'
              >
                <VideoIcon className='size-4' />
                {isStarting ? 'Abriendo selector de pantalla...' : 'Compartir pantalla y crear enlace'}
              </Button>
              )
            : (
              <div className='flex flex-col gap-3'>
                {/* Live muted local preview */}
                <div className='relative aspect-video w-full overflow-hidden rounded-lg bg-black border border-neutral-800'>
                  <video
                    ref={previewVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className='h-full w-full object-contain'
                  />
                  <div className='absolute top-2 left-2 flex items-center gap-1.5 rounded bg-black/75 px-2.5 py-1 text-[0.68rem] text-neutral-200 backdrop-blur-sm'>
                    <span className={signalingStatus === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>●</span>
                    <span>
                      {signalingStatus === 'connected'
                        ? `Señalización cifrada (${connectedBrokers} nodos)`
                        : 'Conectando sala...'}
                    </span>
                  </div>
                </div>

                {!hasAudioTrack && (
                  <div className='rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 leading-snug'>
                    ⚠️ <b>Sin audio en la captura.</b> Haz clic en <b>Cambiar pantalla</b> y marca la casilla <i>&ldquo;También compartir el audio de la pestaña / sistema&rdquo;</i>.
                  </div>
                )}

                {/* Shareable link with accessible copy control */}
                <div className='flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-950/75 p-3'>
                  <label htmlFor={`watch-link-${windowData.id}`} className='text-xs text-neutral-300'>
                    Enlace privado cifrado (compártelo con tus invitados)
                  </label>
                  <div className='flex items-stretch gap-2'>
                    <Input
                      id={`watch-link-${windowData.id}`}
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => { e.currentTarget.select() }}
                      className='flex-1 font-mono bg-neutral-900 border-neutral-700'
                    />
                    <span className='relative inline-flex items-stretch shrink-0'>
                      <button
                        type='button'
                        aria-label='Copiar enlace de la sala'
                        onClick={() => { void handleCopyLink() }}
                        className='min-w-[78px] min-h-[32px] px-3 inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 text-xs text-white transition-colors'
                      >
                        {copyState === 'copied'
                          ? <CheckIcon className='size-3.5 text-emerald-400' aria-hidden='true' />
                          : <CopyIcon className='size-3.5' aria-hidden='true' />}
                        <span>{copyState === 'copied' ? 'Copiado' : 'Copiar'}</span>
                      </button>
                      <span
                        role='status'
                        className={[
                          'sr-only',
                          copyAnnouncement !== '' ? 'opacity-100' : 'opacity-0'
                        ].join(' ')}
                      >
                        {copyAnnouncement}
                      </span>
                    </span>
                  </div>

                  <div className='flex items-center gap-2 pt-0.5'>
                    <a
                      href={whatsappShareHref}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-600/20 hover:bg-emerald-600/35 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors'
                    >
                      Enviar por WhatsApp
                      <ExternalLinkIcon className='size-3' aria-hidden='true' />
                    </a>
                    <a
                      href={shareUrl}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 px-3 py-1.5 text-xs text-neutral-200 transition-colors'
                    >
                      Probar enlace
                      <ExternalLinkIcon className='size-3' aria-hidden='true' />
                    </a>
                  </div>
                </div>

                {/* Live telemetry bar */}
                <div className='rounded-lg border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-xs'>
                  {connectedViewers === 0
                    ? (
                      <p className='text-neutral-400'>
                        Esperando a que alguien abra el enlace... (P2P de baja latencia listo)
                      </p>
                      )
                    : primaryStats != null
                      ? (
                        <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[0.72rem]'>
                          <span className='text-emerald-300 font-semibold'>
                            {primaryStats.width}×{primaryStats.height} · {primaryStats.fps}fps
                          </span>
                          <span className='text-sky-300'>
                            {primaryStats.videoBitrateMbps} Mbps · {primaryStats.codec}
                          </span>
                          <span className='text-neutral-300'>
                            {primaryStats.rttMs != null ? `${primaryStats.rttMs}ms` : '—'} · {primaryStats.routeType}
                          </span>
                          {primaryStats.packetLossPct > 0 && (
                            <span className='text-amber-300'>
                              Loss {primaryStats.packetLossPct}%
                            </span>
                          )}
                          {telemetry?.qualityLimitation != null && telemetry.qualityLimitation !== 'none' && (
                            <span className='text-amber-300'>
                              Límite: {telemetry.qualityLimitation}
                            </span>
                          )}
                        </div>
                        )
                      : (
                        <p className='text-sky-300'>Conectado · calibrando bitrate HD...</p>
                        )}
                </div>

                {/* Mini P2P live chat / reactions from viewer */}
                {connectedViewers > 0 && (
                  <div className='flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-950/50 p-2.5'>
                    <div className='max-h-24 overflow-y-auto flex flex-col gap-1.5 text-xs'>
                      {events.length === 0
                        ? <span className='text-xs text-neutral-500'>Los mensajes y reacciones del invitado aparecerán aquí</span>
                        : events.map((ev) => (
                          <div
                            key={ev.id}
                            className={[
                              'px-2.5 py-1 rounded-md text-xs',
                              ev.sender === 'host'
                                ? 'bg-neutral-800 text-neutral-200 self-end'
                                : 'bg-rose-500/20 text-rose-100 self-start'
                            ].join(' ')}
                          >
                            {ev.text}
                          </div>
                        ))}
                    </div>
                    <form onSubmit={handleSendChat} className='flex gap-2'>
                      <Input
                        value={chatInput}
                        onChange={(e) => { setChatInput(e.target.value) }}
                        placeholder='Escribir un mensaje rápido...'
                        className='flex-1 bg-neutral-900 border-neutral-700'
                      />
                      <Button type='submit' className='px-3 text-xs rounded-md'>
                        Enviar
                      </Button>
                    </form>
                  </div>
                )}

                {/* Action buttons */}
                <div className='flex gap-2'>
                  <Button
                    type='button'
                    onClick={() => { void handleSwapScreen() }}
                    className='flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-md bg-neutral-800 hover:bg-neutral-700 border-neutral-700'
                  >
                    <ReloadIcon className='size-3.5' aria-hidden='true' />
                    Cambiar pantalla
                  </Button>
                  <Button
                    type='button'
                    onClick={() => { void stopBroadcast() }}
                    className='inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs rounded-md bg-red-600/25 hover:bg-red-600/40 border-red-500/40 text-red-200'
                  >
                    <StopIcon className='size-3.5' aria-hidden='true' />
                    Detener
                  </Button>
                </div>
              </div>
              )}

          {/* Helpful Streaming Tips & Optional TURN config using native <details> */}
          <div className='flex flex-col gap-2 border-t border-neutral-800 pt-3 text-xs text-neutral-400'>
            <details>
              <summary className='cursor-pointer text-neutral-300 hover:text-white select-none'>
                Tips para máxima calidad de video y audio
              </summary>
              <ul className='mt-2 list-disc pl-4 space-y-1.5 text-[0.72rem] leading-relaxed'>
                <li><b>Pestaña del navegador</b> ofrece el mejor audio estéreo: elige la pestaña deseada y activa <i>&ldquo;Compartir audio de pestaña&rdquo;</i>.</li>
                <li>Si una ventana o reproductor aparece en <b>pantalla negra</b> al capturarlo, desactiva la <i>Aceleración de gráficos / hardware</i> en ajustes del navegador.</li>
                <li><b>600p Móvil Fluido</b> es el punto exacto para celular (nítido + FPS altos constantes). En 4G débil baja a <b>540p 4G</b>; en laptop/TV sube a <b>720p HD</b> o <b>1080p</b>.</li>
              </ul>
            </details>

            <details open={managedTurnRequiresPin}>
              <summary className='cursor-pointer text-neutral-300 hover:text-white select-none flex items-center justify-between gap-2'>
                <span>TURN / Relay anti-CGNAT (redes estrictas)</span>
                {managedTurnProvider !== 'none'
                  ? (
                    <span className='rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[0.65rem] font-medium text-emerald-300'>
                      {managedTurnProtected ? `Protegido (${managedTurnProvider})` : `Activo (${managedTurnProvider})`}
                    </span>
                    )
                  : managedTurnRequiresPin
                    ? (
                      <span className='rounded-full bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[0.65rem] font-medium text-amber-300'>
                        PIN requerido
                      </span>
                      )
                    : turnUrls.trim() !== ''
                      ? (
                        <span className='rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[0.65rem] font-medium text-emerald-300'>
                          Personalizado
                        </span>
                        )
                      : (
                        <span className='rounded-full bg-neutral-800 border border-neutral-700 px-2 py-0.5 text-[0.65rem] text-neutral-400'>
                          Solo P2P
                        </span>
                        )}
              </summary>
              <div className='mt-2 flex flex-col gap-2.5 rounded-lg bg-neutral-950/70 p-3 border border-neutral-800'>
                <p className='text-[0.72rem] text-neutral-400 leading-relaxed'>
                  {managedTurnProvider !== 'none'
                    ? `TURN ${managedTurnProtected ? 'privado (solo con tu PIN)' : 'automático'} activo vía ${managedTurnProvider}. Cada sala recibe su propia credencial temporal de 4h cifrada.`
                    : managedTurnRequiresPin
                      ? 'El servidor TURN está protegido con TURN_ACCESS_PIN. Ingresa tu PIN de anfitrión aquí una sola vez (quien recibe el enlace NO necesita PIN).'
                      : 'Si las operadoras usan CGNAT estricto, configura Cloudflare/Metered en Vercel o pega aquí un servidor TURN manual.'}
                </p>

                <div className='flex gap-2'>
                  <Input
                    type='password'
                    value={turnPin}
                    onChange={(e) => { setTurnPin(e.target.value) }}
                    placeholder='PIN de anfitrión (TURN_ACCESS_PIN)'
                    className='flex-1 bg-neutral-900 border-neutral-700'
                  />
                  <Button
                    type='button'
                    disabled={isCheckingTurnPin}
                    onClick={() => { void handleSaveTurnPin() }}
                    className='px-3 py-1.5 text-xs rounded-md bg-neutral-800 hover:bg-neutral-700 border-neutral-700'
                  >
                    {isCheckingTurnPin ? 'Verificando...' : 'Guardar PIN'}
                  </Button>
                </div>

                <div className='border-t border-neutral-800/80 pt-2.5 flex flex-col gap-2'>
                  <span className='text-[0.68rem] text-neutral-500'>O pegar TURN manual (opcional):</span>
                  <Input
                    value={turnUrls}
                    onChange={(e) => { setTurnUrls(e.target.value) }}
                    placeholder='https://tu-app.metered.live/api/v1/turn/credentials?apiKey=... o turn:...'
                    className='bg-neutral-900 border-neutral-700'
                  />
                  <div className='grid grid-cols-2 gap-2'>
                    <Input
                      value={turnUser}
                      onChange={(e) => { setTurnUser(e.target.value) }}
                      placeholder='Username (solo si es turn:)'
                      className='bg-neutral-900 border-neutral-700'
                    />
                    <Input
                      type='password'
                      value={turnPass}
                      onChange={(e) => { setTurnPass(e.target.value) }}
                      placeholder='Credential (solo si es turn:)'
                      className='bg-neutral-900 border-neutral-700'
                    />
                  </div>
                  <Button type='button' onClick={handleSaveTurn} className='py-1.5 text-xs rounded-md'>
                    Guardar TURN manual
                  </Button>
                </div>
              </div>
            </details>
          </div>
        </div>
      </Window.Content>
    </Window>
  )
}

export default LiveStreamWindow
