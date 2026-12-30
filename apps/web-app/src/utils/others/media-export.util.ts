import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Conversion,
  Input,
  Mp3OutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat
} from 'mediabunny'

export type ExportFormat = 'mp4' | 'mp4-whatsapp' | 'webm' | 'mp3'

export interface RecordingMetadata {
  engine: 'webcodecs-mp4' | 'mediarecorder'
  mimeType: string
  isWhatsAppReady: boolean
  hasAudio: boolean
  width?: number
  height?: number
}

export interface ConvertRecordingOptions {
  recordingMeta?: RecordingMetadata
  onProgress?: (progress: number) => void
}

export interface ConvertedRecordingResult {
  blob: Blob
  extension: 'mp4' | 'webm' | 'mp3'
  mimeType: string
  wasInstant: boolean
}

let aacRegistered = false
let mp3Registered = false

export const ensureAacEncoderRegistered = async (): Promise<boolean> => {
  if (await canEncodeAudio('aac')) {
    return true
  }

  if (!aacRegistered) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
    aacRegistered = true
  }

  return await canEncodeAudio('aac')
}

export const ensureMp3EncoderRegistered = async (): Promise<boolean> => {
  if (await canEncodeAudio('mp3')) {
    return true
  }

  if (!mp3Registered) {
    const { registerMp3Encoder } = await import('@mediabunny/mp3-encoder')
    registerMp3Encoder()
    mp3Registered = true
  }

  return await canEncodeAudio('mp3')
}

export const toEvenDimension = (value: number): number => {
  const rounded = Math.max(2, Math.floor(value))
  return rounded % 2 === 0 ? rounded : rounded - 1
}

const pickH264LevelHex = (width: number, height: number): string => {
  const pixels = width * height
  if (pixels <= 1280 * 720) return '1f' // Level 3.1
  if (pixels <= 1920 * 1080) return '2a' // Level 4.2 (1080p up to 60fps)
  return '33' // Level 5.1 (1440p / 4K)
}

/**
 * Picks an H.264 Main or Constrained Baseline codec string supported by WebCodecs.
 * WhatsApp (especially Android) plays Main/Baseline without B-frames reliably,
 * whereas High Profile with B-frames is frequently rejected.
 */
export const pickWhatsAppAvcCodecString = async (
  width: number,
  height: number,
  bitrate = 5_000_000
): Promise<string | undefined> => {
  const safeW = toEvenDimension(width)
  const safeH = toEvenDimension(height)
  const levelHex = pickH264LevelHex(safeW, safeH)

  const candidates = [
    `avc1.4d00${levelHex}`, // Main Profile
    `avc1.4240${levelHex}`, // Constrained Baseline
    'avc1.4d002a',
    'avc1.42001f'
  ]

  for (const fullCodecString of candidates) {
    try {
      const supported = await canEncodeVideo('avc', {
        width: safeW,
        height: safeH,
        quality: new Quality({ bitrate }),
        fullCodecString,
        latencyMode: 'realtime'
      })
      if (supported) {
        return fullCodecString
      }
    } catch {
      // Try next candidate
    }
  }

  return undefined
}

export const canRecordNativeMp4WithWebCodecs = async (
  width: number,
  height: number,
  hasAudio: boolean
): Promise<boolean> => {
  if (typeof VideoEncoder === 'undefined') {
    return false
  }

  const safeW = toEvenDimension(width)
  const safeH = toEvenDimension(height)

  try {
    const canVideo = await canEncodeVideo('avc', {
      width: safeW,
      height: safeH,
      quality: new Quality({ bitrate: 5_000_000 }),
      latencyMode: 'realtime'
    })
    if (!canVideo) {
      return false
    }

    if (hasAudio) {
      const canAudio = await ensureAacEncoderRegistered()
      if (!canAudio) {
        return false
      }
    }

    return true
  } catch {
    return false
  }
}

export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export const convertRecordingBlob = async (
  sourceBlob: Blob,
  targetFormat: ExportFormat,
  options: ConvertRecordingOptions = {}
): Promise<ConvertedRecordingResult> => {
  const { recordingMeta, onProgress } = options

  // Fast path: already recorded natively via Mediabunny WebCodecs as WhatsApp-ready MP4
  if (targetFormat === 'mp4' && recordingMeta?.isWhatsAppReady === true) {
    onProgress?.(1)
    return {
      blob: sourceBlob,
      extension: 'mp4',
      mimeType: 'video/mp4',
      wasInstant: true
    }
  }

  // Fast path: already WebM and no WebCodecs available
  if (targetFormat === 'webm' && sourceBlob.type.includes('webm') && typeof VideoEncoder === 'undefined') {
    onProgress?.(1)
    return {
      blob: sourceBlob,
      extension: 'webm',
      mimeType: 'video/webm',
      wasInstant: true
    }
  }

  const input = new Input({
    source: new BlobSource(sourceBlob),
    formats: ALL_FORMATS
  })

  try {
    if (targetFormat === 'mp3') {
      const audioTracks = await input.getAudioTracks()
      if (audioTracks.length === 0) {
        throw new Error('This recording has no audio track to export as MP3.')
      }

      const canMp3 = await ensureMp3EncoderRegistered()
      if (!canMp3) {
        throw new Error('MP3 encoder is not available in this browser.')
      }

      const target = new BufferTarget()
      const output = new Output({
        format: new Mp3OutputFormat(),
        target
      })

      const conversion = await Conversion.init({
        input,
        output,
        video: { discard: true },
        audio: {
          codec: 'mp3',
          quality: new Quality({ bitrate: 192_000 })
        }
      })

      if (!conversion.isValid) {
        throw new Error('Could not initialize MP3 conversion for this recording.')
      }

      conversion.onProgress = (progress) => { onProgress?.(progress) }
      await conversion.execute()

      if (target.buffer == null) {
        throw new Error('MP3 export produced an empty buffer.')
      }

      return {
        blob: new Blob([target.buffer], { type: 'audio/mpeg' }),
        extension: 'mp3',
        mimeType: 'audio/mpeg',
        wasInstant: false
      }
    }

    const videoTrack = await input.getPrimaryVideoTrack()
    const audioTracks = await input.getAudioTracks()
    const srcWidth = videoTrack?.displayWidth ?? recordingMeta?.width ?? 1280
    const srcHeight = videoTrack?.displayHeight ?? recordingMeta?.height ?? 720

    if (targetFormat === 'mp4' || targetFormat === 'mp4-whatsapp') {
      if (audioTracks.length > 0) {
        await ensureAacEncoderRegistered()
      }

      let outWidth = toEvenDimension(srcWidth)
      let outHeight = toEvenDimension(srcHeight)
      let targetVideoBitrate = 6_000_000
      let targetAudioBitrate = 128_000

      if (targetFormat === 'mp4-whatsapp') {
        // Fit comfortably inside 720p & WhatsApp ~14.5 MB safe limit
        if (outHeight > 720) {
          const scale = 720 / outHeight
          outHeight = 720
          outWidth = toEvenDimension(outWidth * scale)
        }

        const durationSec = Math.max(1, await input.computeDuration())
        const targetTotalBytes = 14.2 * 1024 * 1024
        const totalBitsPerSec = (targetTotalBytes * 8) / durationSec
        targetAudioBitrate = 96_000
        const computedVideoBps = Math.floor(totalBitsPerSec - targetAudioBitrate)
        targetVideoBitrate = Math.min(2_600_000, Math.max(450_000, computedVideoBps))
      }

      const fullCodecString = await pickWhatsAppAvcCodecString(outWidth, outHeight, targetVideoBitrate)
      const target = new BufferTarget()
      const output = new Output({
        format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
        target
      })

      const conversion = await Conversion.init({
        input,
        output,
        video: {
          width: outWidth,
          height: outHeight,
          fit: 'contain',
          codec: 'avc',
          quality: new Quality({ bitrate: targetVideoBitrate }),
          forceTranscode: true,
          ...(fullCodecString != null ? { fullCodecString } : {})
        },
        audio: audioTracks.length > 0
          ? {
              codec: 'aac',
              quality: new Quality({ bitrate: targetAudioBitrate }),
              forceTranscode: true
            }
          : { discard: true }
      })

      if (!conversion.isValid) {
        throw new Error('Could not initialize MP4 conversion in this browser.')
      }

      conversion.onProgress = (progress) => { onProgress?.(progress) }
      await conversion.execute()

      if (target.buffer == null) {
        throw new Error('MP4 export produced an empty buffer.')
      }

      return {
        blob: new Blob([target.buffer], { type: 'video/mp4' }),
        extension: 'mp4',
        mimeType: 'video/mp4',
        wasInstant: false
      }
    }

    // Target format: seekable WebM (VP9/VP8 + Opus)
    const target = new BufferTarget()
    const output = new Output({
      format: new WebMOutputFormat(),
      target
    })

    const canVp9 = await canEncodeVideo('vp9', {
      width: toEvenDimension(srcWidth),
      height: toEvenDimension(srcHeight),
      quality: new Quality({ bitrate: 5_000_000 })
    })

    const conversion = await Conversion.init({
      input,
      output,
      video: {
        codec: canVp9 ? 'vp9' : 'vp8',
        quality: new Quality({ bitrate: 5_000_000 })
      },
      audio: audioTracks.length > 0
        ? {
            codec: 'opus',
            quality: new Quality({ bitrate: 128_000 })
          }
        : { discard: true }
    })

    if (!conversion.isValid) {
      throw new Error('Could not initialize WebM conversion in this browser.')
    }

    conversion.onProgress = (progress) => { onProgress?.(progress) }
    await conversion.execute()

    if (target.buffer == null) {
      throw new Error('WebM export produced an empty buffer.')
    }

    return {
      blob: new Blob([target.buffer], { type: 'video/webm' }),
      extension: 'webm',
      mimeType: 'video/webm',
      wasInstant: false
    }
  } finally {
    input.dispose()
  }
}
