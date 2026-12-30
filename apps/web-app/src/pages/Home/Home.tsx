import { CWindowType } from '@/models'
import { MainLayout } from '@/pages/Home/layouts'
import { useWindowSystemStore } from '@/services/store/zustand'
import { GlobeIcon, VideoIcon } from '@radix-ui/react-icons'
import { Suspense, lazy } from 'react'

const RecordingWindow = lazy(async () => import('@/pages/Home/components/feature/RecordingWindow/RecordingWindow'))
const WatchRecordingWindow = lazy(async () => import('@/pages/Home/components/feature/WatchRecordingWindow/WatchRecordingWindow'))
const DownloadRecordingWindow = lazy(async () => import('@/pages/Home/components/feature/DownloadRecordingWindow/DownloadRecordingWindow'))
const LiveStreamWindow = lazy(async () => import('@/pages/Home/components/feature/LiveStreamWindow/LiveStreamWindow'))

const windowComponents = {
  [CWindowType.record]: RecordingWindow,
  [CWindowType.watchRecord]: WatchRecordingWindow,
  [CWindowType.downloadRecord]: DownloadRecordingWindow,
  [CWindowType.liveStream]: LiveStreamWindow
} as const

const HomePage = () => {
  const { windows, addWindow } = useWindowSystemStore((state) => ({
    windows: state.windows,
    addWindow: state.addWindow
  }))

  const openScreenRecorder = () => {
    addWindow({
      id: crypto.randomUUID(),
      name: 'Screen recording',
      type: CWindowType.record,
      recordingCoreType: 'screen'
    })
  }

  const openLiveCinema = () => {
    addWindow({
      id: crypto.randomUUID(),
      name: 'Pantalla en Vivo (WebRTC)',
      type: CWindowType.liveStream
    })
  }

  const openWebcamRecorder = () => {
    addWindow({
      id: crypto.randomUUID(),
      name: 'Webcam recording',
      type: CWindowType.record,
      recordingCoreType: 'web-cam'
    })
  }

  return (
    <MainLayout>
      <div className='relative h-full flex flex-col justify-center items-center z-10 px-4'>
        {windows.length === 0 && (
          <section
            aria-label='Acciones rápidas'
            className='max-w-xl w-full flex flex-col items-center gap-5 text-center'
          >
            <div className='flex flex-col gap-1.5'>
              <h1 className='text-2xl sm:text-3xl font-bold tracking-tight text-white'>
                Graba en MP4 o comparte tu pantalla en HD
              </h1>
              <p className='text-xs sm:text-sm text-neutral-400'>
                Grabación nativa en MP4 (H.264 + AAC) lista para WhatsApp y sala privada WebRTC en 1080p sin pixelación.
              </p>
            </div>

            <div className='grid grid-cols-1 sm:grid-cols-2 gap-3 w-full'>
              <button
                type='button'
                onClick={openScreenRecorder}
                className='group flex flex-col items-start gap-2 rounded-xl border border-neutral-800 bg-neutral-900/90 hover:bg-neutral-800/90 hover:border-emerald-500/50 p-4 text-left transition-all'
              >
                <span className='inline-flex items-center gap-2 text-emerald-400 text-xs font-semibold'>
                  <VideoIcon className='size-4' aria-hidden='true' />
                  MP4 · Listo para WhatsApp
                </span>
                <span className='text-base font-bold text-white'>
                  Grabar pantalla / pestaña
                </span>
                <span className='text-xs text-neutral-400 leading-relaxed'>
                  Exporta al instante en MP4 H.264 + AAC (FastStart), WebM o MP3 sin esperar servidor.
                </span>
              </button>

              <button
                type='button'
                onClick={openLiveCinema}
                className='group flex flex-col items-start gap-2 rounded-xl border border-neutral-800 bg-neutral-900/90 hover:bg-neutral-800/90 hover:border-rose-500/50 p-4 text-left transition-all'
              >
                <span className='inline-flex items-center gap-2 text-rose-400 text-xs font-semibold'>
                  <GlobeIcon className='size-4' aria-hidden='true' />
                  WebRTC P2P · 1080p + Audio Estéreo
                </span>
                <span className='text-base font-bold text-white'>
                  Compartir pantalla con enlace
                </span>
                <span className='text-xs text-neutral-400 leading-relaxed'>
                  Crea un enlace privado cifrado para compartir tu pantalla en vivo hasta 15 Mbps con buffer anti-cortes.
                </span>
              </button>
            </div>

            <button
              type='button'
              onClick={openWebcamRecorder}
              className='text-xs text-neutral-400 hover:text-white underline underline-offset-4 transition-colors'
            >
              O abrir ventana de grabación con Webcam
            </button>
          </section>
        )}

        <Suspense>
          {
            windows.map(windowData => {
              const WindowComponent = windowComponents[windowData.type]

              // @ts-expect-error we need to type this better to avoid to use a ts-expect
              return <WindowComponent key={windowData.id} {...{ windowData }} />
            })
          }
        </Suspense>
      </div>
    </MainLayout>
  )
}

export default HomePage
