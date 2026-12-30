import { LoggerService } from '@/services/others'
import {
  BufferTarget,
  MediaStreamAudioTrackSource,
  MediaStreamVideoTrackSource,
  Mp4OutputFormat,
  Output,
  Quality
} from 'mediabunny'
import {
  canRecordNativeMp4WithWebCodecs,
  pickWhatsAppAvcCodecString,
  toEvenDimension,
  type RecordingMetadata
} from './media-export.util'

export type RecordingType = 'screen' | 'web-cam'

const DEFAULT_SCREEN_CONSTRAINTS: DisplayMediaStreamOptions = {
  video: {
    frameRate: {
      ideal: 30,
      max: 60
    },
    displaySurface: 'browser'
  },
  audio: {
    sampleRate: 48000,
    channelCount: 2,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false
  },
  // @ts-expect-error systemAudio, monitorTypeSurfaces, suppressLocalAudioPlayback are Chromium display capture hints
  systemAudio: 'include',
  monitorTypeSurfaces: 'include',
  suppressLocalAudioPlayback: false
}

const DEFAULT_WEBCAM_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 30 }
  },
  audio: {
    sampleRate: 48000,
    channelCount: 2,
    echoCancellation: true,
    noiseSuppression: false,
    autoGainControl: false
  }
}

export class CustomMediaRecorder {
  private mediaStreamInstance: MediaStream | null = null
  private mediaRecorderInstance: MediaRecorder | null = null
  private mp4Output: Output<Mp4OutputFormat, BufferTarget> | null = null
  private mp4Target: BufferTarget | null = null
  private mp4VideoSource: MediaStreamVideoTrackSource | null = null
  private mp4AudioSource: MediaStreamAudioTrackSource | null = null
  private finalBlobPromise: Promise<Blob> | null = null
  private recordingMeta: RecordingMetadata = {
    engine: 'mediarecorder',
    mimeType: 'video/mp4',
    isWhatsAppReady: false,
    hasAudio: false
  }

  private readonly recordingType: RecordingType
  private readonly streamOptions: DisplayMediaStreamOptions | MediaStreamConstraints
  private recordedChunks: Blob[] = []
  private selectedMimeType: string = ''
  private stoppedPromise: Promise<void> = Promise.resolve()

  constructor (recordingType: RecordingType, mediaValues?: DisplayMediaStreamOptions | MediaStreamConstraints) {
    this.recordingType = recordingType

    if (recordingType === 'screen') {
      this.streamOptions = {
        ...DEFAULT_SCREEN_CONSTRAINTS,
        ...(mediaValues as DisplayMediaStreamOptions)
      }
    } else {
      this.streamOptions = {
        ...DEFAULT_WEBCAM_CONSTRAINTS,
        ...(mediaValues as MediaStreamConstraints)
      }
    }
  }

  async startStreaming () {
    if (this.recordingType === 'screen') {
      this.mediaStreamInstance = await navigator.mediaDevices.getDisplayMedia(
        this.streamOptions as DisplayMediaStreamOptions
      )
    } else {
      this.mediaStreamInstance = await navigator.mediaDevices.getUserMedia(
        this.streamOptions as MediaStreamConstraints
      )
    }

    const videoTrack = this.mediaStreamInstance.getVideoTracks()[0]
    if (videoTrack != null) {
      LoggerService.message(
        { trackSettings: videoTrack.getSettings() },
        'screen-recorder.util --> startStreaming'
      )
    }

    return this.mediaStreamInstance
  }

  async stopStreaming () {
    const tracks = this.mediaStreamInstance?.getTracks()
    tracks?.forEach((track) => {
      track.stop()
    })
  }

  getRecordingMetadata (): RecordingMetadata {
    return this.recordingMeta
  }

  private getPreferredFallbackMimeType (): string {
    const candidateMimeTypes = [
      'video/mp4;codecs=avc1.4d002a,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ]

    if (typeof MediaRecorder !== 'undefined') {
      for (const mimeType of candidateMimeTypes) {
        if (MediaRecorder.isTypeSupported(mimeType)) {
          return mimeType
        }
      }
    }

    return ''
  }

  private async tryStartWebCodecsMp4Recording (): Promise<boolean> {
    if (this.mediaStreamInstance == null) return false

    const videoTrack = this.mediaStreamInstance.getVideoTracks()[0]
    if (videoTrack == null) return false

    const audioTrack = this.mediaStreamInstance.getAudioTracks()[0]
    const settings = videoTrack.getSettings()
    const rawWidth = settings.width ?? 1280
    const rawHeight = settings.height ?? 720
    const evenWidth = toEvenDimension(rawWidth)
    const evenHeight = toEvenDimension(rawHeight)
    const hasAudio = audioTrack != null

    const supported = await canRecordNativeMp4WithWebCodecs(evenWidth, evenHeight, hasAudio)
    if (!supported) {
      return false
    }

    try {
      const targetBitrate = evenWidth * evenHeight >= 1920 * 1080 ? 6_000_000 : 4_000_000
      const fullCodecString = await pickWhatsAppAvcCodecString(evenWidth, evenHeight, targetBitrate)

      const target = new BufferTarget()
      const output = new Output({
        format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
        target
      })

      const needsEvenResize = evenWidth !== rawWidth || evenHeight !== rawHeight
      const videoSource = new MediaStreamVideoTrackSource(videoTrack, {
        codec: 'avc',
        quality: new Quality({ bitrate: targetBitrate }),
        keyFrameInterval: 2,
        latencyMode: 'realtime',
        sizeChangeBehavior: 'contain',
        ...(fullCodecString != null ? { fullCodecString } : {}),
        ...(needsEvenResize ? { transform: { width: evenWidth, height: evenHeight } } : {})
      })
      videoSource.errorPromise.catch((err) => {
        LoggerService.message(err, 'CustomMediaRecorder -> WebCodecs videoSource error', 'error')
      })
      output.addVideoTrack(videoSource)

      let audioSource: MediaStreamAudioTrackSource | null = null
      if (audioTrack != null) {
        audioSource = new MediaStreamAudioTrackSource(audioTrack, {
          codec: 'aac',
          quality: new Quality({ bitrate: 128_000 })
        })
        audioSource.errorPromise.catch((err) => {
          LoggerService.message(err, 'CustomMediaRecorder -> WebCodecs audioSource error', 'error')
        })
        output.addAudioTrack(audioSource)
      }

      await output.start()

      this.mp4Output = output
      this.mp4Target = target
      this.mp4VideoSource = videoSource
      this.mp4AudioSource = audioSource
      this.selectedMimeType = 'video/mp4'
      this.recordingMeta = {
        engine: 'webcodecs-mp4',
        mimeType: 'video/mp4',
        isWhatsAppReady: true,
        hasAudio,
        width: evenWidth,
        height: evenHeight
      }

      LoggerService.message(
        { engine: 'webcodecs-mp4', fullCodecString, width: evenWidth, height: evenHeight, hasAudio },
        'CustomMediaRecorder -> started native MP4 recording'
      )

      return true
    } catch (error) {
      LoggerService.message(error, 'CustomMediaRecorder -> WebCodecs MP4 init failed, falling back to MediaRecorder', 'error')
      this.mp4Output = null
      this.mp4Target = null
      this.mp4VideoSource = null
      this.mp4AudioSource = null
      return false
    }
  }

  async startRecording () {
    if (this.mediaStreamInstance == null) {
      return
    }

    this.recordedChunks = []
    this.finalBlobPromise = null
    this.mp4Output = null
    this.mp4Target = null
    this.mp4VideoSource = null
    this.mp4AudioSource = null

    // 1. Primary path: Native WebCodecs + Mediabunny monolithic FastStart MP4 (H.264 Main + AAC-LC)
    const startedWebCodecs = await this.tryStartWebCodecsMp4Recording()
    if (startedWebCodecs) {
      return
    }

    // 2. Fallback path: Browser MediaRecorder
    this.selectedMimeType = this.getPreferredFallbackMimeType()
    const videoTrack = this.mediaStreamInstance.getVideoTracks()[0]
    const settings = videoTrack?.getSettings()
    const hasAudio = this.mediaStreamInstance.getAudioTracks().length > 0

    const options: MediaRecorderOptions = {
      mimeType: this.selectedMimeType !== '' ? this.selectedMimeType : undefined,
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 192_000
    }

    try {
      this.mediaRecorderInstance = new MediaRecorder(this.mediaStreamInstance, options)
    } catch (error) {
      LoggerService.message(error, 'CustomMediaRecorder -> startRecording fallback', 'error')
      this.mediaRecorderInstance = new MediaRecorder(this.mediaStreamInstance)
    }

    const recorder = this.mediaRecorderInstance
    const actualMime = recorder.mimeType !== '' ? recorder.mimeType : (this.selectedMimeType !== '' ? this.selectedMimeType : 'video/webm')
    this.selectedMimeType = actualMime
    this.recordingMeta = {
      engine: 'mediarecorder',
      mimeType: actualMime,
      isWhatsAppReady: false, // MediaRecorder outputs fMP4 or WebM; export util normalizes to WhatsApp MP4
      hasAudio,
      width: settings?.width,
      height: settings?.height
    }

    this.stoppedPromise = new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => { resolve() }, { once: true })
    })

    recorder.addEventListener('dataavailable', (event: BlobEvent) => {
      if (event.data.size > 0) {
        this.recordedChunks.push(event.data)
      }
    })

    recorder.start()
  }

  async pauseRecording () {
    if (this.mp4Output != null) {
      this.mp4VideoSource?.pause()
      this.mp4AudioSource?.pause()
      return
    }

    if (this.mediaRecorderInstance == null) {
      return
    }
    this.mediaRecorderInstance.pause()
  }

  async resumeRecording () {
    if (this.mp4Output != null) {
      this.mp4VideoSource?.resume()
      this.mp4AudioSource?.resume()
      return
    }

    if (this.mediaRecorderInstance == null) {
      return
    }
    this.mediaRecorderInstance.resume()
  }

  async stopRecording () {
    if (this.mp4Output != null) {
      if (this.finalBlobPromise == null) {
        const output = this.mp4Output
        const target = this.mp4Target
        this.finalBlobPromise = (async () => {
          if (output.state === 'started') {
            await output.finalize()
          }
          const buffer = target?.buffer
          return new Blob(buffer != null ? [buffer] : [], { type: 'video/mp4' })
        })()
      }
      await this.finalBlobPromise
      return
    }

    if (this.mediaRecorderInstance == null) {
      return
    }
    if (this.mediaRecorderInstance.state !== 'inactive') {
      this.mediaRecorderInstance.stop()
    }
  }

  async getVideoAndAudioBlob (): Promise<Blob> {
    if (this.finalBlobPromise != null) {
      return await this.finalBlobPromise
    }

    await this.stoppedPromise

    const type = this.selectedMimeType !== '' ? this.selectedMimeType : 'video/webm'
    return new Blob(this.recordedChunks, { type })
  }

  async onStopStreaming (callback: () => void) {
    this.mediaStreamInstance?.getVideoTracks()[0]?.addEventListener('ended', callback)
  }

  async removeOnStopStreaming (callback: () => void) {
    this.mediaStreamInstance?.getVideoTracks()[0]?.removeEventListener('ended', callback)
  }
}
