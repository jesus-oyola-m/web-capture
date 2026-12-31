import {
  CinemaViewerSession,
  STREAM_QUALITY_PRESETS,
  type CinemaChatEvent,
  type StreamQualityPresetId,
  type StreamTelemetry,
  type ViewerConnectionPhase
} from '@/utils/webrtc'
import {
  ChatBubbleIcon,
  EnterFullScreenIcon,
  ExitFullScreenIcon,
  InfoCircledIcon,
  ReloadIcon,
  SpeakerLoudIcon,
  SpeakerOffIcon
} from '@radix-ui/react-icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

const QUICK_REACTIONS = [
  { label: '❤️', kind: 'reaction' as const, text: '❤️' },
  { label: '😂', kind: 'reaction' as const, text: '😂' },
  { label: '🔥', kind: 'reaction' as const, text: '🔥' },
  { label: '⏸️ Pausa', kind: 'alert' as const, text: '⏸️ ¡Pausa un seg!' },
  { label: '🔊 +Audio', kind: 'alert' as const, text: '🔊 Sube un poquito el audio' }
]

const BUFFER_OPTIONS = [
  { ms: 80, label: 'Rápido (80ms)' },
  { ms: 300, label: 'Cine (300ms)' },
  { ms: 500, label: 'Ultra estable (500ms)' }
]

interface FloatingReaction {
  id: string
  text: string
}

const WatchLivePage = () => {
  const { roomId = '' } = useParams<{ roomId: string }>()
  const secretKey = typeof window !== 'undefined' ? window.location.hash.slice(1) : ''

  const [phase, setPhase] = useState<ViewerConnectionPhase>('connecting-signaling')
  const [errorDetail, setErrorDetail] = useState<string | null>(null)
  const [telemetry, setTelemetry] = useState<StreamTelemetry | null>(null)
  const [presetId, setPresetId] = useState<StreamQualityPresetId>('smooth-720p60')
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain')
  const [bufferMs, setBufferMs] = useState(300)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const [showChat, setShowChat] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [events, setEvents] = useState<CinemaChatEvent[]>([])
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([])
  const [chatText, setChatText] = useState('')

  const containerRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const sessionRef = useRef<CinemaViewerSession | null>(null)
  const hideHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const pushFloating = useCallback((text: string) => {
    const id = crypto.randomUUID()
    setFloatingReactions((prev) => [...prev.slice(-6), { id, text }])
    setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((item) => item.id !== id))
    }, 3200)
  }, [])

  const revealHudTemporarily = useCallback(() => {
    setHudVisible(true)
    if (hideHudTimerRef.current != null) clearTimeout(hideHudTimerRef.current)
    hideHudTimerRef.current = setTimeout(() => {
      setHudVisible(false)
    }, 3200)
  }, [])

  useEffect(() => {
    if (roomId === '' || secretKey === '') return

    const session = new CinemaViewerSession({
      roomId,
      secretKey,
      jitterBufferMs: bufferMs,
      callbacks: {
        onPhaseChange: (nextPhase) => {
          setPhase(nextPhase)
          if (nextPhase === 'live' || nextPhase === 'waiting-host') {
            setErrorDetail(null)
          }
        },
        onErrorDetail: (detail) => {
          setErrorDetail(detail)
        },
        onStream: (stream) => {
          const videoEl = videoRef.current
          if (videoEl == null) return
          videoEl.srcObject = stream
          videoEl.volume = volume
          videoEl.muted = false

          videoEl.play().then(() => {
            setNeedsAudioUnlock(false)
            setIsMuted(false)
          }).catch(() => {
            // Browser blocked unmuted autoplay: start muted video immediately & ask 1 click to unlock sound
            videoEl.muted = true
            setIsMuted(true)
            setNeedsAudioUnlock(true)
            void videoEl.play().catch(() => undefined)
          })
        },
        onTelemetry: (stats) => {
          setTelemetry(stats)
        },
        onPresetLabel: (id) => {
          setPresetId(id)
        },
        onCinemaEvent: (ev) => {
          setEvents((prev) => [...prev.slice(-29), ev])
          pushFloating(ev.text)
        }
      }
    })

    sessionRef.current = session
    session.start()

    return () => {
      if (hideHudTimerRef.current != null) clearTimeout(hideHudTimerRef.current)
      void session.stop()
      sessionRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, secretKey])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement != null)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
    }
  }, [])

  const handleUnlockAudio = async (enterFullscreen: boolean) => {
    const videoEl = videoRef.current
    if (videoEl != null) {
      videoEl.muted = false
      videoEl.volume = volume > 0 ? volume : 1
      try {
        await videoEl.play()
      } catch {
        // Ignore play errors
      }
    }
    setIsMuted(false)
    setNeedsAudioUnlock(false)

    if (enterFullscreen && containerRef.current != null && document.fullscreenElement == null) {
      try {
        await containerRef.current.requestFullscreen()
      } catch {
        // Ignore fullscreen rejection on mobile iOS
      }
    }
    revealHudTemporarily()
  }

  const handleToggleMute = () => {
    const videoEl = videoRef.current
    if (videoEl == null) return
    const nextMuted = !isMuted
    videoEl.muted = nextMuted
    setIsMuted(nextMuted)
    if (!nextMuted && volume === 0) {
      videoEl.volume = 0.8
      setVolume(0.8)
    }
  }

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol)
    const videoEl = videoRef.current
    if (videoEl != null) {
      videoEl.volume = nextVol
      videoEl.muted = nextVol === 0
    }
    setIsMuted(nextVol === 0)
  }

  const handleBufferChange = (nextMs: number) => {
    setBufferMs(nextMs)
    sessionRef.current?.setJitterBufferMs(nextMs)
  }

  const handleToggleFullscreen = async () => {
    if (containerRef.current == null) return
    try {
      if (document.fullscreenElement == null) {
        await containerRef.current.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // Fallback for Safari iOS video fullscreen
      const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
      vid?.webkitEnterFullscreen?.()
    }
  }

  const handleTogglePiP = async () => {
    const videoEl = videoRef.current
    if (videoEl == null || !document.pictureInPictureEnabled) return
    try {
      if (document.pictureInPictureElement != null) {
        await document.exitPictureInPicture()
      } else {
        await videoEl.requestPictureInPicture()
      }
    } catch {
      // Ignore PiP rejection
    }
  }

  const handleQuickReaction = (kind: 'reaction' | 'alert', text: string) => {
    if (sessionRef.current == null) return
    const sent = sessionRef.current.sendCinemaEvent(kind, text)
    setEvents((prev) => [...prev.slice(-29), sent])
    pushFloating(text)
  }

  const handleSendChat = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmed = chatText.trim()
    if (trimmed === '' || sessionRef.current == null) return
    const sent = sessionRef.current.sendCinemaEvent('chat', trimmed)
    setEvents((prev) => [...prev.slice(-29), sent])
    setChatText('')
  }

  if (roomId === '' || secretKey === '') {
    return (
      <main className='min-h-[100dvh] bg-neutral-950 text-white grid place-items-center p-6 text-center'>
        <div className='max-w-md flex flex-col items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900/90 p-6'>
          <h1 className='text-xl font-bold'>Enlace incompleto</h1>
          <p className='text-sm text-neutral-400'>
            Este enlace privado necesita la clave completa después del símbolo <code>#</code>. Pide al anfitrión que vuelva a copiar el enlace completo.
          </p>
          <Link
            to='/'
            className='mt-2 rounded-md border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 px-4 py-2 text-sm text-white'
          >
            Ir al inicio
          </Link>
        </div>
      </main>
    )
  }

  const showControls = hudVisible || phase !== 'live' || needsAudioUnlock || showChat

  return (
    <main
      ref={containerRef}
      onMouseMove={revealHudTemporarily}
      onTouchStart={revealHudTemporarily}
      className='relative h-[100dvh] w-screen overflow-hidden bg-black text-white select-none'
    >
      {/* Main cinema video element */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        width={1920}
        height={1080}
        onDoubleClick={() => { void handleToggleFullscreen() }}
        className={[
          'h-full w-full bg-black transition-all duration-200',
          fitMode === 'cover' ? 'object-cover' : 'object-contain'
        ].join(' ')}
      />

      {/* Floating reaction pills */}
      <div
        aria-live='polite'
        className='pointer-events-none fixed right-5 bottom-24 z-30 flex flex-col items-end gap-2'
      >
        {floatingReactions.map((item) => (
          <div
            key={item.id}
            className='rounded-full bg-black/75 border border-white/15 px-3.5 py-1.5 text-sm font-medium text-white shadow-lg backdrop-blur-md animate-bounce'
          >
            {item.text}
          </div>
        ))}
      </div>

      {/* Waiting / Reconnecting / Ended overlay */}
      {phase !== 'live' && (
        <div className='absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm p-6 text-center'>
          <div className='max-w-sm flex flex-col items-center gap-3 rounded-2xl border border-neutral-800 bg-neutral-900/90 p-6 shadow-2xl'>
            {phase === 'host-ended'
              ? (
                <>
                  <h1 className='text-lg font-bold'>La transmisión terminó</h1>
                  <p className='text-xs text-neutral-400'>
                    La pantalla compartida se cerró. Si vuelven a compartir con este mismo enlace puedes reconectar aquí.
                  </p>
                  <button
                    type='button'
                    onClick={() => { sessionRef.current?.reconnect() }}
                    className='mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white'
                  >
                    <ReloadIcon className='size-3.5' aria-hidden='true' />
                    Reconectar
                  </button>
                </>
                )
              : (
                <>
                  <span className='size-8 rounded-full border-2 border-rose-500 border-t-transparent animate-spin' aria-hidden='true' />
                  <h1 className='text-lg font-bold'>
                    <span>
                      {phase === 'connecting-signaling'
                        ? 'Conectando a la sala privada...'
                        : phase === 'waiting-host'
                          ? 'Esperando la pantalla compartida...'
                          : phase === 'negotiating'
                            ? 'Negociando video HD + Audio Estéreo...'
                            : phase === 'reconnecting'
                              ? 'Reconectando señal P2P...'
                              : 'No se pudo establecer la conexión'}
                    </span>
                  </h1>
                  <p className='text-xs text-neutral-400'>
                    Sala <code className='text-neutral-200'>{roomId}</code> · Cifrado extremo a extremo · Buffer {bufferMs}ms
                  </p>
                  {errorDetail != null && (
                    <p className='text-[0.72rem] text-amber-300/95 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 leading-relaxed'>
                      {errorDetail}
                    </p>
                  )}
                  {(phase === 'reconnecting' || phase === 'error' || errorDetail != null) && (
                    <button
                      type='button'
                      onClick={() => { sessionRef.current?.reconnect() }}
                      className='mt-1 inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 px-3 py-1.5 text-xs text-white'
                    >
                      <ReloadIcon className='size-3.5' aria-hidden='true' />
                      Reintentar ahora
                    </button>
                  )}
                </>
                )}
          </div>
        </div>
      )}

      {/* Autoplay sound unlock CTA */}
      {phase === 'live' && needsAudioUnlock && (
        <div className='absolute inset-0 z-25 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4'>
          <div className='flex flex-col items-center gap-3'>
            <button
              type='button'
              onClick={() => { void handleUnlockAudio(true) }}
              className='inline-flex items-center gap-2.5 rounded-full bg-rose-600 hover:bg-rose-500 px-6 py-3.5 text-sm font-bold text-white shadow-[0_0_40px_rgba(225,29,72,0.5)] transition-transform hover:scale-105'
            >
              <SpeakerLoudIcon className='size-5' aria-hidden='true' />
              Activar sonido y ver en pantalla completa
            </button>
            <button
              type='button'
              onClick={() => { void handleUnlockAudio(false) }}
              className='text-xs text-neutral-300 hover:text-white underline'
            >
              Solo activar sonido
            </button>
          </div>
        </div>
      )}

      {/* Top Cinema HUD */}
      <header
        className={[
          'absolute top-0 inset-x-0 z-30 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/40 to-transparent px-4 py-3 transition-opacity duration-300',
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        ].join(' ')}
      >
        <div className='flex items-center gap-2'>
          <span className='inline-flex items-center gap-1.5 rounded-full bg-rose-600/90 px-2.5 py-0.5 text-[0.68rem] font-bold tracking-wide text-white'>
            <span className='size-1.5 rounded-full bg-white animate-pulse' />
            EN VIVO
          </span>
          <span className='text-xs font-medium text-neutral-200 hidden sm:inline'>
            {STREAM_QUALITY_PRESETS[presetId]?.shortLabel ?? 'Cine HD'}
          </span>
          {telemetry != null && telemetry.width > 0 && (
            <span className='rounded bg-white/10 px-2 py-0.5 font-mono text-[0.68rem] text-emerald-300 backdrop-blur-sm'>
              {telemetry.height}p · {telemetry.fps}fps · {telemetry.videoBitrateMbps} Mbps
            </span>
          )}
        </div>

        <div className='flex items-center gap-2'>
          <button
            type='button'
            aria-label='Mostrar estadísticas de conexión'
            onClick={() => { setShowStats((s) => !s) }}
            className='inline-flex items-center gap-1 rounded-md border border-white/15 bg-black/60 hover:bg-black/80 px-2.5 py-1 text-xs text-neutral-200 backdrop-blur-sm'
          >
            <InfoCircledIcon className='size-3.5' aria-hidden='true' />
            <span className='hidden sm:inline'>Calidad</span>
          </button>
          <button
            type='button'
            aria-label='Abrir chat de la sala'
            onClick={() => { setShowChat((s) => !s) }}
            className='inline-flex items-center gap-1 rounded-md border border-white/15 bg-black/60 hover:bg-black/80 px-2.5 py-1 text-xs text-neutral-200 backdrop-blur-sm'
          >
            <ChatBubbleIcon className='size-3.5' aria-hidden='true' />
            <span className='hidden sm:inline'>Chat</span>
          </button>
        </div>
      </header>

      {/* Expandable Quality & Stats panel */}
      {showStats && (
        <aside
          aria-label='Calidad y estadísticas en vivo'
          className='absolute top-14 right-4 z-30 w-72 rounded-xl border border-white/15 bg-black/90 p-3.5 text-xs backdrop-blur-md shadow-xl flex flex-col gap-3'
        >
          <div className='flex flex-col gap-1.5'>
            <label htmlFor='viewer-quality-select' className='font-semibold text-neutral-200'>
              Calidad de video (en vivo)
            </label>
            <select
              id='viewer-quality-select'
              value={presetId}
              onChange={(e) => {
                const next = e.target.value as StreamQualityPresetId
                setPresetId(next)
                sessionRef.current?.requestPreset(next)
              }}
              className='w-full rounded-md border border-white/20 bg-neutral-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-rose-500'
            >
              {Object.values(STREAM_QUALITY_PRESETS).map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className='flex flex-col gap-1.5 md:hidden'>
            <label htmlFor='viewer-buffer-mobile' className='font-semibold text-neutral-200'>
              Buffer anti-cortes
            </label>
            <select
              id='viewer-buffer-mobile'
              value={bufferMs}
              onChange={(e) => { handleBufferChange(Number(e.target.value)) }}
              className='w-full rounded-md border border-white/20 bg-neutral-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-rose-500'
            >
              {BUFFER_OPTIONS.map((opt) => (
                <option key={opt.ms} value={opt.ms}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {telemetry != null && (
            <div className='border-t border-white/10 pt-2.5'>
              <h2 className='font-semibold text-neutral-200 mb-2'>Señal en vivo</h2>
              <dl className='grid grid-cols-2 gap-y-1 text-[0.7rem] font-mono'>
                <dt className='text-neutral-400'>Resolución</dt>
                <dd className='text-right text-emerald-300'>{telemetry.width}×{telemetry.height}</dd>
                <dt className='text-neutral-400'>FPS</dt>
                <dd className='text-right'>{telemetry.fps} fps</dd>
                <dt className='text-neutral-400'>Video</dt>
                <dd className='text-right text-sky-300'>{telemetry.videoBitrateMbps} Mbps</dd>
                <dt className='text-neutral-400'>Audio Opus</dt>
                <dd className='text-right'>{telemetry.audioBitrateKbps} kbps</dd>
                <dt className='text-neutral-400'>Codec</dt>
                <dd className='text-right'>{telemetry.codec}</dd>
                <dt className='text-neutral-400'>Latencia</dt>
                <dd className='text-right'>{telemetry.rttMs != null ? `${telemetry.rttMs} ms` : '—'}</dd>
                <dt className='text-neutral-400'>Pérdida</dt>
                <dd className='text-right'>{telemetry.packetLossPct}%</dd>
                <dt className='text-neutral-400'>Ruta</dt>
                <dd className='text-right'>{telemetry.routeType}</dd>
              </dl>
            </div>
          )}
        </aside>
      )}

      {/* Optional compact P2P Chat drawer */}
      {showChat && (
        <aside
          aria-label='Chat privado de la película'
          className='absolute right-4 bottom-20 z-30 w-72 max-h-80 flex flex-col rounded-xl border border-white/15 bg-black/85 p-3 backdrop-blur-md shadow-2xl'
        >
          <div className='flex items-center justify-between pb-2 border-b border-white/10'>
            <span className='text-xs font-semibold'>Chat P2P (privado)</span>
            <button
              type='button'
              onClick={() => { setShowChat(false) }}
              className='text-xs text-neutral-400 hover:text-white'
            >
              Cerrar
            </button>
          </div>
          <div className='flex-1 overflow-y-auto py-2 flex flex-col gap-1.5 min-h-[120px]'>
            {events.length === 0
              ? <p className='text-[0.7rem] text-neutral-500'>Escribe algo o manda una reacción sin salir de la transmisión.</p>
              : events.map((ev) => (
                <div
                  key={ev.id}
                  className={[
                    'rounded-lg px-2.5 py-1 text-xs max-w-[85%]',
                    ev.sender === 'viewer'
                      ? 'bg-rose-600/40 text-white self-end'
                      : 'bg-neutral-800 text-neutral-100 self-start'
                  ].join(' ')}
                >
                  {ev.text}
                </div>
              ))}
          </div>
          <form onSubmit={handleSendChat} className='flex gap-1.5 pt-2 border-t border-white/10'>
            <input
              type='text'
              value={chatText}
              onChange={(e) => { setChatText(e.target.value) }}
              placeholder='Mensaje rápido...'
              className='flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-xs text-white outline-none focus:border-rose-500'
            />
            <button
              type='submit'
              className='rounded-md bg-rose-600 hover:bg-rose-500 px-2.5 py-1 text-xs font-medium text-white'
            >
              Enviar
            </button>
          </form>
        </aside>
      )}

      {/* Bottom Cinema Controls HUD */}
      <footer
        className={[
          'absolute bottom-0 inset-x-0 z-30 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 py-3.5 transition-opacity duration-300',
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        ].join(' ')}
      >
        {/* Left: Audio controls */}
        <div className='flex items-center gap-2'>
          <button
            type='button'
            aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
            onClick={handleToggleMute}
            className='min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-md bg-white/10 hover:bg-white/20 text-white'
          >
            {isMuted
              ? <SpeakerOffIcon className='size-4 text-rose-400' aria-hidden='true' />
              : <SpeakerLoudIcon className='size-4' aria-hidden='true' />}
          </button>
          <input
            type='range'
            aria-label='Volumen'
            min={0}
            max={1}
            step={0.05}
            value={isMuted ? 0 : volume}
            onChange={(e) => { handleVolumeChange(Number(e.target.value)) }}
            className='w-20 sm:w-28 accent-rose-500 cursor-pointer'
          />
        </div>

        {/* Center: Quick reactions */}
        <div className='flex items-center gap-1 flex-wrap'>
          {QUICK_REACTIONS.map((item) => (
            <button
              key={item.label}
              type='button'
              onClick={() => { handleQuickReaction(item.kind, item.text) }}
              className='rounded-full border border-white/15 bg-black/50 hover:bg-white/20 px-2.5 py-1 text-[0.7rem] text-white backdrop-blur-sm transition-colors'
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Right: Anti-jitter buffer, Aspect Fit, PiP, Fullscreen */}
        <div className='flex items-center gap-2'>
          <label className='hidden md:inline-flex items-center gap-1.5 text-[0.7rem] text-neutral-300'>
            <span>Buffer</span>
            <select
              aria-label='Buffer anti-cortes'
              value={bufferMs}
              onChange={(e) => { handleBufferChange(Number(e.target.value)) }}
              className='rounded border border-white/20 bg-black/75 px-1.5 py-1 text-[0.7rem] text-white outline-none'
            >
              {BUFFER_OPTIONS.map((opt) => (
                <option key={opt.ms} value={opt.ms}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type='button'
            onClick={() => { setFitMode((m) => (m === 'contain' ? 'cover' : 'contain')) }}
            className='rounded-md border border-white/15 bg-white/10 hover:bg-white/20 px-2.5 py-1 text-xs text-white'
          >
            {fitMode === 'contain' ? 'Ajustar' : 'Llenar'}
          </button>

          {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
            <button
              type='button'
              onClick={() => { void handleTogglePiP() }}
              className='hidden sm:inline-flex rounded-md border border-white/15 bg-white/10 hover:bg-white/20 px-2.5 py-1 text-xs text-white'
            >
              PiP
            </button>
          )}

          <button
            type='button'
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            onClick={() => { void handleToggleFullscreen() }}
            className='min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-md bg-white/15 hover:bg-white/25 text-white'
          >
            {isFullscreen
              ? <ExitFullScreenIcon className='size-4' aria-hidden='true' />
              : <EnterFullScreenIcon className='size-4' aria-hidden='true' />}
          </button>
        </div>
      </footer>
    </main>
  )
}

export default WatchLivePage
