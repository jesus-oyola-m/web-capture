import { getEnv } from '@/services/others'

export type StreamQualityPresetId =
  | 'mobile-600p'
  | 'smooth-720p60'
  | 'lite-540p'
  | 'cinema-1080p30'

export type PreferredVideoCodec = 'auto' | 'h264' | 'vp9' | 'av1'

export interface StreamQualityPreset {
  id: StreamQualityPresetId
  label: string
  shortLabel: string
  description: string
  targetHeight: number
  maxBitrate: number
  startBitrateKbps: number
  minBitrateKbps: number
  maxBitrateKbps: number
  maxFramerate: number
  degradationPreference: RTCDegradationPreference
  audioBitrate: number
}

export const STREAM_QUALITY_PRESETS: Record<StreamQualityPresetId, StreamQualityPreset> = {
  'mobile-600p': {
    id: 'mobile-600p',
    label: '600p Móvil Fluido · 60fps (3.8 Mbps · Recomendado)',
    shortLabel: '600p Móvil',
    description: 'Punto exacto para celular: 1066×600 nítido, FPS altos y constantes sin tirones y ligero para larga distancia',
    targetHeight: 600,
    maxBitrate: 3_800_000,
    startBitrateKbps: 2600,
    minBitrateKbps: 1400,
    maxBitrateKbps: 4200,
    maxFramerate: 60,
    degradationPreference: 'balanced',
    audioBitrate: 192_000
  },
  'smooth-720p60': {
    id: 'smooth-720p60',
    label: '720p HD Fluido · 60fps (5.0 Mbps)',
    shortLabel: '720p HD',
    description: '1280×720 súper nítido y fluido en celular o laptop con buen Wi-Fi (hasta 5.0 Mbps)',
    targetHeight: 720,
    maxBitrate: 5_000_000,
    startBitrateKbps: 3200,
    minBitrateKbps: 1600,
    maxBitrateKbps: 5500,
    maxFramerate: 60,
    degradationPreference: 'balanced',
    audioBitrate: 192_000
  },
  'lite-540p': {
    id: 'lite-540p',
    label: '540p Ultra Fluido / 4G · 60fps (2.8 Mbps)',
    shortLabel: '540p 4G',
    description: 'Máximos FPS constantes y consumo mínimo para datos 4G o Wi-Fi débil (960×540)',
    targetHeight: 540,
    maxBitrate: 2_800_000,
    startBitrateKbps: 1800,
    minBitrateKbps: 900,
    maxBitrateKbps: 3200,
    maxFramerate: 60,
    degradationPreference: 'balanced',
    audioBitrate: 160_000
  },
  'cinema-1080p30': {
    id: 'cinema-1080p30',
    label: 'Full HD 1080p · Laptop/TV (7.0 Mbps)',
    shortLabel: 'Full HD 1080p',
    description: '1080p real para ver en pantalla grande o laptop con conexión rápida (hasta 7.0 Mbps)',
    targetHeight: 1080,
    maxBitrate: 7_000_000,
    startBitrateKbps: 4000,
    minBitrateKbps: 2200,
    maxBitrateKbps: 8000,
    maxFramerate: 60,
    degradationPreference: 'balanced',
    audioBitrate: 256_000
  }
}

export interface CustomTurnConfig {
  urls: string
  username: string
  credential: string
}

const CUSTOM_TURN_STORAGE_KEY = 'webcapture:custom-turn-config'
const TURN_PIN_STORAGE_KEY = 'webcapture:turn-access-pin'

export const loadTurnAccessPin = (): string => {
  try {
    return localStorage.getItem(TURN_PIN_STORAGE_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export const saveTurnAccessPin = (pin: string): void => {
  const trimmed = pin.trim()
  if (trimmed === '') {
    localStorage.removeItem(TURN_PIN_STORAGE_KEY)
  } else {
    localStorage.setItem(TURN_PIN_STORAGE_KEY, trimmed)
  }
  cachedManagedTurn = null
}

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

export interface ManagedTurnResult {
  provider: string
  iceServers: RTCIceServer[]
  requiresPin: boolean
  protected: boolean
  error?: string
}

export interface FetchManagedTurnOptions {
  forceRefresh?: boolean
  roomId?: string
  pin?: string
}

const isValidIceServerEntry = (entry: unknown): entry is RTCIceServer => {
  if (entry == null || typeof entry !== 'object') return false
  const urls = (entry as { urls?: unknown }).urls
  if (typeof urls === 'string') return urls.trim() !== ''
  if (Array.isArray(urls)) {
    return urls.some((u) => typeof u === 'string' && u.trim() !== '')
  }
  return false
}

const normalizeIceServerList = (raw: unknown): RTCIceServer[] => {
  if (raw == null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list.filter(isValidIceServerEntry)
}

const dedupeIceServers = (servers: RTCIceServer[]): RTCIceServer[] => {
  const seen = new Set<string>()
  const out: RTCIceServer[] = []
  for (const server of servers) {
    const key = JSON.stringify(server)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(server)
    }
  }
  return out
}

export const extractRelayIceServers = (servers: RTCIceServer[]): RTCIceServer[] => {
  return servers.filter((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls]
    return urls.some((u) => /^turns?:/i.test(u.trim()))
  })
}

let cachedManagedTurn: { cacheKey: string, expiresAt: number, result: ManagedTurnResult } | null = null
let pendingManagedTurn: { cacheKey: string, promise: Promise<ManagedTurnResult> } | null = null

export const fetchManagedTurnServers = async (
  options?: FetchManagedTurnOptions
): Promise<ManagedTurnResult> => {
  const emptyResult: ManagedTurnResult = {
    provider: 'none',
    iceServers: [],
    requiresPin: false,
    protected: false
  }
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return emptyResult
  }

  const forceRefresh = options?.forceRefresh === true
  const roomId = options?.roomId?.trim() ?? ''
  const effectivePin = options?.pin !== undefined ? options.pin.trim() : loadTurnAccessPin()
  const cacheKey = `${roomId}::${effectivePin}`

  const now = Date.now()
  if (!forceRefresh && cachedManagedTurn != null && cachedManagedTurn.cacheKey === cacheKey && cachedManagedTurn.expiresAt > now) {
    return cachedManagedTurn.result
  }

  if (!forceRefresh && pendingManagedTurn != null && pendingManagedTurn.cacheKey === cacheKey) {
    return await pendingManagedTurn.promise
  }

  const promise = (async (): Promise<ManagedTurnResult> => {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, 3000)
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      }
      if (effectivePin !== '') {
        headers['x-turn-pin'] = effectivePin
      }

      const response = await fetch('/api/turn', {
        method: 'POST',
        headers,
        body: JSON.stringify(roomId !== '' ? { roomId } : {}),
        cache: 'no-store',
        signal: controller.signal
      })

      const contentType = response.headers.get('content-type') ?? ''
      if (!contentType.includes('application/json')) {
        cachedManagedTurn = { cacheKey, expiresAt: Date.now() + 60_000, result: emptyResult }
        return emptyResult
      }

      const data = await response.json() as {
        provider?: unknown
        iceServers?: unknown
        requiresPin?: unknown
        protected?: unknown
        error?: unknown
      }

      const errorText = typeof data?.error === 'string' ? data.error : undefined

      if (response.status === 401 || data?.requiresPin === true) {
        const locked: ManagedTurnResult = {
          provider: 'locked',
          iceServers: [],
          requiresPin: true,
          protected: true,
          ...(errorText != null ? { error: errorText } : {})
        }
        cachedManagedTurn = { cacheKey, expiresAt: Date.now() + 30_000, result: locked }
        return locked
      }

      if (!response.ok) {
        cachedManagedTurn = { cacheKey, expiresAt: Date.now() + 60_000, result: emptyResult }
        return emptyResult
      }

      const iceServers = normalizeIceServerList(data?.iceServers)
      const provider = typeof data?.provider === 'string' ? data.provider : 'none'
      const result: ManagedTurnResult = {
        provider,
        iceServers,
        requiresPin: false,
        protected: data?.protected === true,
        ...(errorText != null ? { error: errorText } : {})
      }

      // Cache valid room-scoped TURN credentials for 20 minutes (Cloudflare TTL is 4h)
      const ttlMs = iceServers.length > 0 ? 20 * 60_000 : 10_000
      cachedManagedTurn = { cacheKey, expiresAt: Date.now() + ttlMs, result }
      return result
    } catch {
      cachedManagedTurn = { cacheKey, expiresAt: Date.now() + 30_000, result: emptyResult }
      return emptyResult
    } finally {
      clearTimeout(timer)
      if (pendingManagedTurn?.cacheKey === cacheKey) {
        pendingManagedTurn = null
      }
    }
  })()

  pendingManagedTurn = { cacheKey, promise }
  return await promise
}

const fetchRemoteIceServersUrl = async (url: string): Promise<RTCIceServer[]> => {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 3500)
  try {
    const response = await fetch(url, { method: 'GET', cache: 'no-store', signal: controller.signal })
    if (!response.ok) return []
    const data = await response.json() as { iceServers?: unknown } | unknown[]
    if (Array.isArray(data)) return normalizeIceServerList(data)
    return normalizeIceServerList(data?.iceServers)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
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
  if (effectiveTurn != null && effectiveTurn.urls.trim() !== '' && !/^https?:\/\//i.test(effectiveTurn.urls.trim())) {
    servers.push({
      urls: effectiveTurn.urls.split(',').map((u) => u.trim()).filter(Boolean),
      ...(effectiveTurn.username !== '' ? { username: effectiveTurn.username } : {}),
      ...(effectiveTurn.credential !== '' ? { credential: effectiveTurn.credential } : {})
    })
  }

  return dedupeIceServers(servers)
}

export const resolveIceServers = async (
  customTurn?: CustomTurnConfig | null,
  extraIceServers?: RTCIceServer[] | null,
  options?: { roomId?: string, skipManagedFetch?: boolean }
): Promise<RTCIceServer[]> => {
  const baseServers = getIceServers(customTurn)
  const hasForwardedRelay = extractRelayIceServers(extraIceServers ?? []).length > 0
  const managed = (options?.skipManagedFetch === true || hasForwardedRelay)
    ? { provider: 'forwarded', iceServers: [] }
    : await fetchManagedTurnServers({ roomId: options?.roomId })

  const effectiveTurn = customTurn !== undefined ? customTurn : loadCustomTurnConfig()
  let remoteCustomServers: RTCIceServer[] = []
  if (effectiveTurn != null && /^https?:\/\//i.test(effectiveTurn.urls.trim())) {
    remoteCustomServers = await fetchRemoteIceServersUrl(effectiveTurn.urls.trim())
  }

  return dedupeIceServers([
    ...baseServers,
    ...managed.iceServers,
    ...remoteCustomServers,
    ...(extraIceServers ?? [])
  ])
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

  // Default 'auto' prioritizes H.264 first because hardware encode/decode is universal
  // across desktop & mobile and avoids 15fps software-VP9 CPU bottlenecks on Linux.
  const orderMap: Record<PreferredVideoCodec, string[]> = {
    auto: ['video/h264', 'video/vp9', 'video/av1', 'video/vp8'],
    h264: ['video/h264', 'video/vp9', 'video/av1', 'video/vp8'],
    vp9: ['video/vp9', 'video/h264', 'video/av1', 'video/vp8'],
    av1: ['video/av1', 'video/h264', 'video/vp9', 'video/vp8']
  }

  const priorityList = orderMap[preferred]
  const compareCodecs = (a: RTCRtpCodecCapability, b: RTCRtpCodecCapability): number => {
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
  }

  const prioritized = typeof capabilities.codecs.toSorted === 'function'
    ? capabilities.codecs.toSorted(compareCodecs)
    : [...capabilities.codecs].sort(compareCodecs)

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
 * Tunes WebRTC SDP for high-clarity smooth streaming:
 * 1. Forces true Stereo Hi-Fi Opus (256 kbps, stereo=1, sprop-stereo=1, FEC ON, DTX OFF)
 *    instead of WebRTC's mono 32 kbps speech default.
 * 2. Sets video bandwidth hints (b=AS, b=TIAS, x-google-start/min/max-bitrate) so
 *    Chrome ramps straight up to crisp HD in ~1-2 seconds instead of staying pixelated.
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

    // Tune Opus a=fmtp line for stereo Hi-Fi audio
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

export const computeScaleFactor = (sourceHeight: number | undefined, targetHeight: number): number => {
  if (sourceHeight == null || sourceHeight <= targetHeight * 1.02) {
    return 1
  }
  return Number((sourceHeight / targetHeight).toFixed(3))
}

export const applyTrackCapturePreset = async (
  track: MediaStreamTrack | null | undefined,
  preset: StreamQualityPreset
): Promise<void> => {
  if (track == null || track.readyState !== 'live' || typeof track.applyConstraints !== 'function') {
    return
  }

  const targetHeight = preset.targetHeight
  const targetWidth = Math.round((targetHeight * 16) / 9)

  try {
    await track.applyConstraints({
      width: { ideal: targetWidth, max: Math.max(targetWidth, 1920) },
      height: { ideal: targetHeight, max: Math.max(targetHeight, 1080) },
      frameRate: { ideal: preset.maxFramerate, max: 60 }
    })
  } catch {
    // Fallback gracefully to RTP scaleResolutionDownBy if browser restricts constraints
  }
}

export const applySenderEncodingPreset = async (
  sender: RTCRtpSender,
  preset: StreamQualityPreset
): Promise<void> => {
  const sourceHeight = sender.track?.getSettings().height
  const scaleDownBy = computeScaleFactor(sourceHeight, preset.targetHeight)

  try {
    const params = sender.getParameters()
    if (params.encodings == null || params.encodings.length === 0) {
      params.encodings = [{}]
    }

    const encoding = params.encodings[0]
    encoding.maxBitrate = preset.maxBitrate
    encoding.maxFramerate = preset.maxFramerate
    encoding.scaleResolutionDownBy = scaleDownBy
    encoding.priority = 'high'
    encoding.networkPriority = 'high'
    params.degradationPreference = preset.degradationPreference

    await sender.setParameters(params)
  } catch {
    try {
      const params = sender.getParameters()
      if (params.encodings == null || params.encodings.length === 0) {
        params.encodings = [{}]
      }
      params.encodings[0].maxBitrate = preset.maxBitrate
      params.encodings[0].maxFramerate = preset.maxFramerate
      params.encodings[0].scaleResolutionDownBy = scaleDownBy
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
