import { getEnv } from '@/services/others'

export type StreamQualityPresetId =
  | 'cinema-1080p30'
  | 'ultra-1080p60'
  | 'balanced-1080p30'
  | 'smooth-720p30'

export type PreferredVideoCodec = 'auto' | 'vp9' | 'h264' | 'av1'

export interface StreamQualityPreset {
  id: StreamQualityPresetId
  label: string
  shortLabel: string
  description: string
  maxBitrate: number
  startBitrateKbps: number
  minBitrateKbps: number
  maxBitrateKbps: number
  maxFramerate: number
  scaleResolutionDownBy: number
  degradationPreference: RTCDegradationPreference
  audioBitrate: number
}

export const STREAM_QUALITY_PRESETS: Record<StreamQualityPresetId, StreamQualityPreset> = {
  'cinema-1080p30': {
    id: 'cinema-1080p30',
    label: 'HD 1080p · 30fps (Recomendado video)',
    shortLabel: 'HD 1080p30',
    description: 'Máxima nitidez para video a 24/30fps sin pixelar escenas oscuras (hasta 10 Mbps)',
    maxBitrate: 10_000_000,
    startBitrateKbps: 4500,
    minBitrateKbps: 2000,
    maxBitrateKbps: 12_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-resolution',
    audioBitrate: 256_000
  },
  'ultra-1080p60': {
    id: 'ultra-1080p60',
    label: 'Ultra 1080p · 60fps (15 Mbps)',
    shortLabel: 'Ultra 1080p60',
    description: 'Ideal para 60fps, demos fluidas o gaming con buena conexión de subida',
    maxBitrate: 15_000_000,
    startBitrateKbps: 6000,
    minBitrateKbps: 3000,
    maxBitrateKbps: 18_000,
    maxFramerate: 60,
    scaleResolutionDownBy: 1,
    degradationPreference: 'maintain-resolution',
    audioBitrate: 256_000
  },
  'balanced-1080p30': {
    id: 'balanced-1080p30',
    label: 'Balanceado 1080p · 30fps (5.5 Mbps)',
    shortLabel: 'Balanceado HD',
    description: 'Buen equilibrio si la conexión internacional tiene picos de tráfico',
    maxBitrate: 5_500_000,
    startBitrateKbps: 2500,
    minBitrateKbps: 1200,
    maxBitrateKbps: 6500,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
    degradationPreference: 'balanced',
    audioBitrate: 192_000
  },
  'smooth-720p30': {
    id: 'smooth-720p30',
    label: 'Fluido 720p · 30fps (3.5 Mbps)',
    shortLabel: 'Fluido 720p',
    description: 'Cero pixelación incluso con internet limitado o Wi-Fi débil',
    maxBitrate: 3_500_000,
    startBitrateKbps: 1800,
    minBitrateKbps: 900,
    maxBitrateKbps: 4000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1.5,
    degradationPreference: 'maintain-framerate',
    audioBitrate: 160_000
  }
}

export interface CustomTurnConfig {
  urls: string
  username: string
  credential: string
}

const CUSTOM_TURN_STORAGE_KEY = 'webcapture:custom-turn-config'

export const loadCustomTurnConfig = (): CustomTurnConfig | null => {
  try {
    const raw = localStorage.getItem(CUSTOM_TURN_STORAGE_KEY)
    if (raw == null || raw === '') return null
    const parsed = JSON.parse(raw) as Partial<CustomTurnConfig>
    if (parsed.urls == null || parsed.urls.trim() === '') return null
    return {
      urls: parsed.urls.trim(),
      username: parsed.username?.trim() ?? '',
      credential: parsed.credential?.trim() ?? ''
    }
  } catch {
    return null
  }
}

export const saveCustomTurnConfig = (config: CustomTurnConfig | null): void => {
  if (config == null || config.urls.trim() === '') {
    localStorage.removeItem(CUSTOM_TURN_STORAGE_KEY)
    return
  }
  localStorage.setItem(CUSTOM_TURN_STORAGE_KEY, JSON.stringify(config))
}

export const getIceServers = (customTurn?: CustomTurnConfig | null): RTCIceServer[] => {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]

  const envTurnUrl = getEnv('VITE_TURN_URL') as string | undefined
  const envTurnUser = getEnv('VITE_TURN_USERNAME') as string | undefined
  const envTurnPass = getEnv('VITE_TURN_CREDENTIAL') as string | undefined

  if (envTurnUrl != null && envTurnUrl.trim() !== '') {
    servers.push({
      urls: envTurnUrl.split(',').map((u) => u.trim()).filter(Boolean),
      ...(envTurnUser != null ? { username: envTurnUser } : {}),
      ...(envTurnPass != null ? { credential: envTurnPass } : {})
    })
  }

  const effectiveTurn = customTurn !== undefined ? customTurn : loadCustomTurnConfig()
  if (effectiveTurn != null && effectiveTurn.urls.trim() !== '') {
    servers.push({
      urls: effectiveTurn.urls.split(',').map((u) => u.trim()).filter(Boolean),
      ...(effectiveTurn.username !== '' ? { username: effectiveTurn.username } : {}),
      ...(effectiveTurn.credential !== '' ? { credential: effectiveTurn.credential } : {})
    })
  }

  return servers
}

export const applyCodecPreferences = (
  transceiver: RTCRtpTransceiver,
  preferred: PreferredVideoCodec
): void => {
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
    return
  }
  if (typeof transceiver.setCodecPreferences !== 'function') {
    return
  }

  const capabilities = RTCRtpSender.getCapabilities('video')
  if (capabilities == null || capabilities.codecs.length === 0) {
    return
  }

  const orderMap: Record<PreferredVideoCodec, string[]> = {
    auto: ['video/vp9', 'video/h264', 'video/av1', 'video/vp8'],
    vp9: ['video/vp9', 'video/h264', 'video/av1', 'video/vp8'],
    h264: ['video/h264', 'video/vp9', 'video/av1', 'video/vp8'],
    av1: ['video/av1', 'video/vp9', 'video/h264', 'video/vp8']
  }

  const priorityList = orderMap[preferred]
  const prioritized = capabilities.codecs.toSorted((a, b) => {
    const aMime = a.mimeType.toLowerCase()
    const bMime = b.mimeType.toLowerCase()
    const aIdx = priorityList.indexOf(aMime)
    const bIdx = priorityList.indexOf(bMime)
    const normA = aIdx === -1 ? 99 : aIdx
    const normB = bIdx === -1 ? 99 : bIdx
    if (normA !== normB) return normA - normB

    // Within H.264, prioritize High/Main packetization-mode=1 profiles
    if (aMime === 'video/h264') {
      const aHigh = a.sdpFmtpLine?.includes('profile-level-id=6400') === true ? 0 : 1
      const bHigh = b.sdpFmtpLine?.includes('profile-level-id=6400') === true ? 0 : 1
      return aHigh - bHigh
    }
    return 0
  })

  try {
    transceiver.setCodecPreferences(prioritized)
  } catch {
    // Ignore if browser restricts codec ordering
  }
}

const upsertFmtpParams = (existingLine: string, params: Record<string, string>): string => {
  const spaceIdx = existingLine.indexOf(' ')
  if (spaceIdx === -1) return existingLine
  const prefix = existingLine.slice(0, spaceIdx)
  const rest = existingLine.slice(spaceIdx + 1)

  const kvPairs = new Map<string, string>()
  for (const token of rest.split(';')) {
    const trimmed = token.trim()
    if (trimmed === '') continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) {
      kvPairs.set(trimmed, '')
    } else {
      kvPairs.set(trimmed.slice(0, eqIdx).trim(), trimmed.slice(eqIdx + 1).trim())
    }
  }

  for (const [key, val] of Object.entries(params)) {
    kvPairs.set(key, val)
  }

  const serialized = Array.from(kvPairs.entries())
    .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
    .join(';')

  return `${prefix} ${serialized}`
}

/**
 * Tunes WebRTC SDP for cinema-grade movie watching:
 * 1. Forces true Stereo Hi-Fi Opus (256 kbps, stereo=1, sprop-stereo=1, FEC ON, DTX OFF)
 *    instead of WebRTC's tinny mono 32 kbps speech default.
 * 2. Sets video bandwidth hints (b=AS, b=TIAS, x-google-start/min/max-bitrate) so
 *    Chrome ramps straight up to crisp 1080p in ~1-2 seconds instead of staying pixelated.
 */
export const tuneSdpForCinema = (sdp: string, preset: StreamQualityPreset): string => {
  const lines = sdp.split('\r\n')
  const opusPayloads = new Set<string>()
  const videoPayloads = new Set<string>()

  let currentSection: 'none' | 'audio' | 'video' | 'other' = 'none'

  for (const line of lines) {
    if (line.startsWith('m=audio')) {
      currentSection = 'audio'
    } else if (line.startsWith('m=video')) {
      currentSection = 'video'
    } else if (line.startsWith('m=')) {
      currentSection = 'other'
    } else if (currentSection === 'audio' && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line)
      if (match != null) opusPayloads.add(match[1])
    } else if (currentSection === 'video' && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+(VP9|H264|AV1|VP8)\/90000/i.exec(line)
      if (match != null) videoPayloads.add(match[1])
    }
  }

  const output: string[] = []
  const seenVideoFmtp = new Set<string>()
  const seenOpusFmtp = new Set<string>()
  currentSection = 'none'

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (line.startsWith('m=audio')) {
      currentSection = 'audio'
      output.push(line)
      continue
    }
    if (line.startsWith('m=video')) {
      currentSection = 'video'
      output.push(line)
      continue
    }
    if (line.startsWith('m=')) {
      currentSection = 'other'
      output.push(line)
      continue
    }

    // Replace/inject bandwidth ceilings inside video section after c= line
    if (currentSection === 'video' && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) {
      continue
    }
    if (currentSection === 'video' && line.startsWith('c=')) {
      output.push(line)
      output.push(`b=AS:${preset.maxBitrateKbps}`)
      output.push(`b=TIAS:${preset.maxBitrate}`)
      continue
    }

    // Tune Opus a=fmtp line for stereo Hi-Fi movie audio
    if (currentSection === 'audio' && line.startsWith('a=fmtp:')) {
      const ptMatch = /^a=fmtp:(\d+)\s/.exec(line)
      if (ptMatch != null && opusPayloads.has(ptMatch[1])) {
        seenOpusFmtp.add(ptMatch[1])
        output.push(
          upsertFmtpParams(line, {
            stereo: '1',
            'sprop-stereo': '1',
            maxaveragebitrate: String(preset.audioBitrate),
            useinbandfec: '1',
            usedtx: '0',
            cbr: '0'
          })
        )
        continue
      }
    }

    // Tune Video codec a=fmtp lines with bitrate ramp hints
    if (currentSection === 'video' && line.startsWith('a=fmtp:')) {
      const ptMatch = /^a=fmtp:(\d+)\s/.exec(line)
      if (ptMatch != null && videoPayloads.has(ptMatch[1])) {
        seenVideoFmtp.add(ptMatch[1])
        output.push(
          upsertFmtpParams(line, {
            'x-google-start-bitrate': String(preset.startBitrateKbps),
            'x-google-min-bitrate': String(preset.minBitrateKbps),
            'x-google-max-bitrate': String(preset.maxBitrateKbps)
          })
        )
        continue
      }
    }

    output.push(line)

    // If a video codec had no a=fmtp line yet, append one right after its rtpmap
    if (currentSection === 'video' && line.startsWith('a=rtpmap:')) {
      const ptMatch = /^a=rtpmap:(\d+)\s+(VP9|H264|AV1|VP8)\/90000/i.exec(line)
      if (ptMatch != null) {
        const pt = ptMatch[1]
        const hasFmtpLater = lines.some((l) => l.startsWith(`a=fmtp:${pt} `))
        if (!hasFmtpLater && !seenVideoFmtp.has(pt)) {
          seenVideoFmtp.add(pt)
          output.push(
            `a=fmtp:${pt} x-google-start-bitrate=${preset.startBitrateKbps};x-google-min-bitrate=${preset.minBitrateKbps};x-google-max-bitrate=${preset.maxBitrateKbps}`
          )
        }
      }
    }

    if (currentSection === 'audio' && line.startsWith('a=rtpmap:')) {
      const ptMatch = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line)
      if (ptMatch != null) {
        const pt = ptMatch[1]
        const hasFmtpLater = lines.some((l) => l.startsWith(`a=fmtp:${pt} `))
        if (!hasFmtpLater && !seenOpusFmtp.has(pt)) {
          seenOpusFmtp.add(pt)
          output.push(
            `a=fmtp:${pt} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=${preset.audioBitrate};usedtx=0;cbr=0`
          )
        }
      }
    }
  }

  return output.join('\r\n')
}

export const applySenderEncodingPreset = async (
  sender: RTCRtpSender,
  preset: StreamQualityPreset
): Promise<void> => {
  try {
    const params = sender.getParameters()
    if (params.encodings == null || params.encodings.length === 0) {
      params.encodings = [{}]
    }

    const encoding = params.encodings[0]
    encoding.maxBitrate = preset.maxBitrate
    encoding.maxFramerate = preset.maxFramerate
    encoding.scaleResolutionDownBy = preset.scaleResolutionDownBy
    encoding.priority = 'high'
    encoding.networkPriority = 'high'
    params.degradationPreference = preset.degradationPreference

    await sender.setParameters(params)
  } catch {
    // Some browsers reject optional fields like degradationPreference; apply core bitrate fallback
    try {
      const params = sender.getParameters()
      if (params.encodings == null || params.encodings.length === 0) {
        params.encodings = [{}]
      }
      params.encodings[0].maxBitrate = preset.maxBitrate
      params.encodings[0].maxFramerate = preset.maxFramerate
      await sender.setParameters(params)
    } catch {
      // Ignore if track ended
    }
  }
}

export const applyAudioSenderBitrate = async (
  sender: RTCRtpSender,
  audioBitrate: number
): Promise<void> => {
  try {
    const params = sender.getParameters()
    if (params.encodings == null || params.encodings.length === 0) {
      params.encodings = [{}]
    }
    params.encodings[0].maxBitrate = audioBitrate
    params.encodings[0].priority = 'high'
    params.encodings[0].networkPriority = 'high'
    await sender.setParameters(params)
  } catch {
    // Ignore on unsupported browsers
  }
}

/**
 * Sets a smooth anti-jitter playout cushion on incoming video & audio tracks.
 * On high-latency international routes (100-150ms RTT), a 250-400ms buffer absorbs
 * packet jitter & NACK retransmissions without collapsing video quality.
 */
export const applyReceiverJitterBuffer = (pc: RTCPeerConnection, targetMs: number): void => {
  const clampedMs = Math.max(0, Math.min(2000, targetMs))
  for (const receiver of pc.getReceivers()) {
    const extended = receiver as RTCRtpReceiver & {
      jitterBufferTarget?: number | null
      playoutDelayHint?: number
    }

    try {
      if ('jitterBufferTarget' in extended) {
        extended.jitterBufferTarget = clampedMs
      } else if ('playoutDelayHint' in extended) {
        extended.playoutDelayHint = clampedMs / 1000
      }
    } catch {
      // Ignore unsupported receiver properties
    }
  }
}
