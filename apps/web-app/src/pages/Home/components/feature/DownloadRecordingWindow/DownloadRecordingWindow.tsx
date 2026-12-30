import { Button, Select, TextField, Window } from '@/components/ui'
import { Input } from '@/components/ui/Input'
import { type DownloadRecordingWindowData } from '@/models'
import { formatFileSize, type ExportFormat } from '@/utils/others'
import { DownloadIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { useDownloadRecording } from './hooks'

interface DownloadRecordingWindowProps {
  windowData: DownloadRecordingWindowData
}

const WHATSAPP_SAFE_BYTES = 16 * 1024 * 1024

export const DownloadRecordingWindow: React.FC<DownloadRecordingWindowProps> = ({ windowData }) => {
  const { downloadRecording, loading, progress } = useDownloadRecording({ windowData })
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('mp4')

  const blobSize = windowData.videoAndAudioBlob?.size ?? 0
  const isNativeWhatsAppMp4 = windowData.recordingMeta?.isWhatsAppReady === true
  const isLargeForWhatsApp = blobSize > WHATSAPP_SAFE_BYTES

  const handleOnSubmitToDownload = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    const formData = e.currentTarget.elements
    const fileNameInput = formData.namedItem('filename') as HTMLInputElement
    const fileName = fileNameInput.value.trim() !== '' ? fileNameInput.value : 'web-capture'

    void downloadRecording(fileName, selectedFormat)
  }

  return (
    <Window
      {...{ windowData }}
      rndconfig={{
        minWidth: 380,
        maxWidth: 480,
        minHeight: 230,
        enableResizing: true,
        default: {
          x: 60,
          y: 96,
          width: 420,
          height: 255
        }
      }}
    >
      <Window.Header
        {...{ windowData }}
        icon={<DownloadIcon className="text-green-400 text-base" />}
      />
      <Window.Content className='!p-3.5'>
        <form
          onSubmit={handleOnSubmitToDownload}
          className='flex flex-col gap-3.5'
        >
          <div className='flex items-center justify-between gap-3 rounded-md bg-neutral-950/75 border border-neutral-800 px-3 py-2 text-xs'>
            <span className={isNativeWhatsAppMp4 ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
              {isNativeWhatsAppMp4
                ? '✓ MP4 H.264 + AAC · Listo para WhatsApp'
                : 'Se convertirá a MP4 H.264 + AAC al exportar'}
            </span>
            <span className='text-neutral-400 font-mono text-[0.72rem] shrink-0'>
              {formatFileSize(blobSize)}
            </span>
          </div>

          {isLargeForWhatsApp && selectedFormat === 'mp4' && (
            <p className='text-[0.72rem] text-amber-300/90 leading-snug rounded-md bg-amber-500/10 border border-amber-500/25 px-3 py-2'>
              Pesa {formatFileSize(blobSize)}. Si WhatsApp te limita por tamaño, elige <b>MP4 Compacto (&lt;15 MB)</b>.
            </p>
          )}

          <div className='grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-3 items-end'>
            <TextField>
              <TextField.Label className='text-xs text-neutral-300'>
                File name
              </TextField.Label>
              <Input
                name='filename'
                defaultValue={windowData.name}
                placeholder='my-recording'
              />
            </TextField>

            <TextField>
              <TextField.Label className='text-xs text-neutral-300'>
                Format
              </TextField.Label>
              <Select
                name='format'
                value={selectedFormat}
                onValueChange={(value) => { setSelectedFormat(value as ExportFormat) }}
                triggerContent={<Select.TriggerContent />}
              >
                <Select.Group>
                  <Select.GroupLabel>
                    Video
                  </Select.GroupLabel>
                  <Select.Item value="mp4">MP4 (WhatsApp)</Select.Item>
                  <Select.Item value="mp4-whatsapp">MP4 Compacto (&lt;15MB)</Select.Item>
                  <Select.Item value="webm">WEBM</Select.Item>
                </Select.Group>

                <Select.Group>
                  <Select.GroupLabel className="px-[25px] text-xs leading-[25px] text-mauve11">
                    Audio
                  </Select.GroupLabel>
                  <Select.Item value="mp3">MP3</Select.Item>
                </Select.Group>
              </Select>
            </TextField>
          </div>

          {loading && (
            <div className='flex flex-col gap-1.5'>
              <div className='flex justify-between text-xs text-neutral-300'>
                <span>Exportando con WebCodecs...</span>
                <span>{progress}%</span>
              </div>
              <progress
                aria-label='Export progress'
                value={progress}
                max={100}
                className='w-full h-1.5 rounded overflow-hidden accent-emerald-400'
              />
            </div>
          )}

          <Button
            type='submit'
            disabled={loading}
            className='w-full py-2 text-xs font-semibold rounded-md bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-500/40 text-emerald-200'
          >
            {loading ? `Exportando (${progress}%)...` : 'Download'}
          </Button>
        </form>
      </Window.Content>
    </Window>
  )
}

export default DownloadRecordingWindow
