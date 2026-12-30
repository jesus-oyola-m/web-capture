import {
  convertRecordingBlob,
  type ExportFormat,
  type RecordingMetadata
} from './media-export.util'

interface DownloadRecordingParams {
  blob: Blob
  title: string
  format: 'mp4' | 'mp3' | 'webm'
}

export class UtilDownloadRecording {
  public async downloadRecording (
    recordingTitle: string,
    recordingBlob: Blob,
    targetFormat: ExportFormat,
    options?: {
      recordingMeta?: RecordingMetadata
      onProgress?: (progress: number) => void
    }
  ) {
    const result = await convertRecordingBlob(recordingBlob, targetFormat, options)
    const cleanTitle = recordingTitle.trim() !== '' ? recordingTitle.trim() : 'web-capture'
    const suffix = targetFormat === 'mp4-whatsapp' ? '-whatsapp' : ''

    this.download({
      blob: result.blob,
      title: `${cleanTitle}${suffix}`,
      format: result.extension
    })

    return result
  }

  public downloadByWebTechs (recordingTitle: string, recordingBlob: Blob, toFormat: 'webm') {
    this.download({ blob: recordingBlob, title: recordingTitle, format: toFormat })
  }

  private download ({ blob, title, format }: DownloadRecordingParams) {
    const recordingURL = URL.createObjectURL(blob)

    const anchorElement = document.createElement('a')
    anchorElement.href = recordingURL
    anchorElement.download = `${title}.${format}`
    anchorElement.click()

    // Small delay before revoking ensures all browsers finish initiating the download
    setTimeout(() => {
      URL.revokeObjectURL(recordingURL)
    }, 1000)
  }
}
