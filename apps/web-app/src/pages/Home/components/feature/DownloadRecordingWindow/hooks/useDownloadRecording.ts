import { type DownloadRecordingWindowData } from '@/models'
import { useWindowSystemStore } from '@/services/store/zustand'
import { toast, UtilDownloadRecording, type ExportFormat } from '@/utils/others'
import { useState } from 'react'

interface DownloadRecordingParams {
  windowData: DownloadRecordingWindowData
}

export const useDownloadRecording = ({ windowData: { videoAndAudioBlob, recordingMeta } }: DownloadRecordingParams) => {
  const [setError] = useWindowSystemStore(state => [state.setError])
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)

  const downloadRecording = async (recordingTitle: string, format: ExportFormat) => {
    if (videoAndAudioBlob == null || loading) return

    setLoading(true)
    setProgress(0)

    try {
      const utilDownloadRecording = new UtilDownloadRecording()
      const result = await utilDownloadRecording.downloadRecording(
        recordingTitle,
        videoAndAudioBlob,
        format,
        {
          recordingMeta,
          onProgress: (p) => { setProgress(Math.round(p * 100)) }
        }
      )

      toast.message(
        result.wasInstant
          ? `Downloaded ${result.extension.toUpperCase()} instantly (WhatsApp ready)`
          : `Converted & downloaded ${result.extension.toUpperCase()}`,
        'success'
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to export recording'
      setError(message)
    } finally {
      setLoading(false)
      setProgress(0)
    }
  }

  return { loading, progress, downloadRecording }
}
