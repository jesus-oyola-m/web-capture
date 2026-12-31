import { EncryptedMqttSignaling, type SignalingStatus } from './mqtt-signaling.util'
import {
  applyAudioSenderBitrate,
  applyCodecPreferences,
  applyReceiverJitterBuffer,
  applySenderEncodingPreset,
  applyTrackCapturePreset,
  extractRelayIceServers,
  fetchManagedTurnServers,
  resolveIceServers,
  STREAM_QUALITY_PRESETS,
  tuneSdpForCinema,
  type CustomTurnConfig,
  type PreferredVideoCodec,
  type StreamQualityPresetId
} from './sdp-tuning.util'

export interface StreamTelemetry {
  width: number
  height: number
  fps: number
  videoBitrateMbps: number
  audioBitrateKbps: number
  rttMs: number | null
  packetLossPct: number
  codec: string
  routeType: 'P2P Directo' | 'TURN Relay' | 'Conectando'
  qualityLimitation: string
}

export interface CinemaChatEvent {
  id: string
  sender: 'host' | 'viewer'
  kind: 'reaction' | 'alert' | 'chat'
  text: string
  timestamp: number
}

type SignalMessage =
  | { type: 'viewer-join' }
  | {
    type: 'offer'
    sessionId: string
    sdp: string
    presetId: StreamQualityPresetId
    turnConfig?: CustomTurnConfig | null
    turnServers?: RTCIceServer[]
  }
  | { type: 'answer', sessionId: string, sdp: string }
  | { type: 'ice', sessionId: string, candidate: RTCIceCandidateInit }
  | { type: 'host-ended' }
  | { type: 'viewer-left' }

type ControlChannelMessage =
  | { type: 'event', event: CinemaChatEvent }
  | { type: 'viewer-telemetry', telemetry: StreamTelemetry }
  | { type: 'preset-updated', presetId: StreamQualityPresetId }
  | { type: 'request-preset', presetId: StreamQualityPresetId }

export interface HostViewerInfo {
  viewerId: string
  state: RTCPeerConnectionState
  telemetry: StreamTelemetry | null
}

interface ViewerPeerEntry {
  viewerId: string
  sessionId: string
  createdAt: number
  pc: RTCPeerConnection
  dc: RTCDataChannel | null
  videoSender: RTCRtpSender | null
  audioSender: RTCRtpSender | null
  relayIceServers: RTCIceServer[]
  pendingIce: RTCIceCandidateInit[]
  remoteDescSet: boolean
  lastBytesSent: number
  lastAudioBytesSent: number
  lastStatsTs: number
  lastSourceHeight: number
  restartingIce: boolean
  viewerTelemetry: StreamTelemetry | null
  hostTelemetry: StreamTelemetry | null
}

const emptyTelemetry = (): StreamTelemetry => ({
  width: 0,
  height: 0,
  fps: 0,
  videoBitrateMbps: 0,
  audioBitrateKbps: 0,
  rttMs: null,
  packetLossPct: 0,
  codec: '—',
  routeType: 'Conectando',
  qualityLimitation: 'none'
})

const classifyRoute = (candidateType?: string): StreamTelemetry['routeType'] => {
  if (candidateType == null) return 'Conectando'
  if (candidateType === 'relay') return 'TURN Relay'
  return 'P2P Directo'
}

export interface CinemaHostCallbacks {
  onSignalingStatus?: (status: SignalingStatus, connectedBrokers: number) => void
  onViewersChange?: (viewers: HostViewerInfo[]) => void
  onHostTelemetry?: (telemetry: StreamTelemetry | null) => void
  onCinemaEvent?: (event: CinemaChatEvent) => void
  onPresetChange?: (presetId: StreamQualityPresetId) => void
}

export class CinemaHostSession {
  private readonly roomId: string
  private readonly signaling: EncryptedMqttSignaling<SignalMessage>
  private readonly callbacks: CinemaHostCallbacks
  private readonly peers = new Map<string, ViewerPeerEntry>()
  private readonly creatingPeers = new Set<string>()
  private readonly customTurn?: CustomTurnConfig | null
  private stream: MediaStream
  private presetId: StreamQualityPresetId
  private readonly preferredCodec: PreferredVideoCodec
  private statsInterval: ReturnType<typeof setInterval> | null = null
  private closed = false

  constructor (params: {
    roomId: string
    secretKey: string
    stream: MediaStream
    presetId: StreamQualityPresetId
    preferredCodec: PreferredVideoCodec
    customTurn?: CustomTurnConfig | null
    callbacks: CinemaHostCallbacks
  }) {
    this.roomId = params.roomId
    this.stream = params.stream
    this.presetId = params.presetId
    this.preferredCodec = params.preferredCodec
    this.customTurn = params.customTurn
    this.callbacks = params.callbacks

    this.applyTrackContentHints(this.stream)

    this.signaling = new EncryptedMqttSignaling<SignalMessage>({
      roomId: params.roomId,
      secretKey: params.secretKey,
      peerId: `host-${crypto.randomUUID().slice(0, 8)}`,
      onStatusChange: (status, count) => {
        this.callbacks.onSignalingStatus?.(status, count)
      },
      onMessage: (msg, fromPeerId) => {
        void this.handleSignal(msg, fromPeerId)
      }
    })
  }

  start (): void {
    this.closed = false
    void fetchManagedTurnServers({ roomId: this.roomId })
    void applyTrackCapturePreset(this.stream.getVideoTracks()[0], STREAM_QUALITY_PRESETS[this.presetId])
    this.signaling.connect()
    this.statsInterval = setInterval(() => {
      void this.collectStats()
    }, 1500)
  }

  async updatePreset (presetId: StreamQualityPresetId): Promise<void> {
    this.presetId = presetId
    const preset = STREAM_QUALITY_PRESETS[presetId]

    await applyTrackCapturePreset(this.stream.getVideoTracks()[0], preset)

    for (const entry of this.peers.values()) {
      if (entry.videoSender != null) {
        entry.lastSourceHeight = entry.videoSender.track?.getSettings().height ?? entry.lastSourceHeight
        await applySenderEncodingPreset(entry.videoSender, preset)
      }
      if (entry.audioSender != null) {
        await applyAudioSenderBitrate(entry.audioSender, preset.audioBitrate)
      }
      if (entry.dc?.readyState === 'open') {
        const msg: ControlChannelMessage = { type: 'preset-updated', presetId }
        entry.dc.send(JSON.stringify(msg))
      }
    }
  }

  async replaceStream (newStream: MediaStream): Promise<void> {
    this.stream = newStream
    this.applyTrackContentHints(newStream)

    const newVideoTrack = newStream.getVideoTracks()[0] ?? null
    const newAudioTrack = newStream.getAudioTracks()[0] ?? null
    const preset = STREAM_QUALITY_PRESETS[this.presetId]

    await applyTrackCapturePreset(newVideoTrack, preset)

    for (const entry of this.peers.values()) {
      if (entry.videoSender != null && newVideoTrack != null) {
        await entry.videoSender.replaceTrack(newVideoTrack)
        entry.lastSourceHeight = newVideoTrack.getSettings().height ?? 0
        await applySenderEncodingPreset(entry.videoSender, preset)
      }
      if (entry.audioSender != null) {
        await entry.audioSender.replaceTrack(newAudioTrack)
      } else if (newAudioTrack != null) {
        // Need renegotiation when audio track wasn't previously present
        entry.audioSender = entry.pc.addTrack(newAudioTrack, newStream)
        await this.sendOffer(entry, false)
      }
    }
  }

  sendCinemaEvent (kind: CinemaChatEvent['kind'], text: string): CinemaChatEvent {
    const event: CinemaChatEvent = {
      id: crypto.randomUUID(),
      sender: 'host',
      kind,
      text,
      timestamp: Date.now()
    }
    const msg: ControlChannelMessage = { type: 'event', event }
    const serialized = JSON.stringify(msg)

    for (const entry of this.peers.values()) {
      if (entry.dc?.readyState === 'open') {
        entry.dc.send(serialized)
      }
    }
    return event
  }

  async stop (): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.statsInterval != null) {
      clearInterval(this.statsInterval)
      this.statsInterval = null
    }

    try {
      await this.signaling.send({ type: 'host-ended' })
    } catch {
      // Best-effort notify
    }

    for (const entry of this.peers.values()) {
      entry.dc?.close()
      entry.pc.close()
    }
    this.peers.clear()
    this.signaling.close()
    this.emitViewers()
    this.callbacks.onHostTelemetry?.(null)
  }

  private applyTrackContentHints (stream: MediaStream): void {
    const videoTrack = stream.getVideoTracks()[0]
    if (videoTrack != null && 'contentHint' in videoTrack) {
      try {
        videoTrack.contentHint = 'motion'
      } catch {
        // Ignore unsupported contentHint
      }
    }
    const audioTrack = stream.getAudioTracks()[0]
    if (audioTrack != null && 'contentHint' in audioTrack) {
      try {
        audioTrack.contentHint = 'music'
      } catch {
        // Ignore unsupported contentHint
      }
    }
  }

  private async handleSignal (msg: SignalMessage, fromPeerId: string): Promise<void> {
    if (this.closed) return

    if (msg.type === 'viewer-join') {
      if (this.creatingPeers.has(fromPeerId)) return
      const existing = this.peers.get(fromPeerId)
      if (
        existing != null &&
        (existing.pc.connectionState === 'new' || existing.pc.connectionState === 'connecting' || existing.pc.connectionState === 'connected') &&
        Date.now() - existing.createdAt < 10_000
      ) {
        // Ignore duplicate viewer-join fired while multi-broker signaling connects
        return
      }
      await this.createPeerForViewer(fromPeerId)
      return
    }

    const entry = this.peers.get(fromPeerId)
    if (entry == null) return

    if (msg.type === 'answer') {
      if (msg.sessionId !== entry.sessionId) return
      try {
        const preset = STREAM_QUALITY_PRESETS[this.presetId]
        const tunedAnswer = tuneSdpForCinema(msg.sdp, preset)
        try {
          await entry.pc.setRemoteDescription({ type: 'answer', sdp: tunedAnswer })
        } catch {
          await entry.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp })
        }
        entry.remoteDescSet = true
        entry.restartingIce = false

        for (const candidate of entry.pendingIce.splice(0)) {
          try {
            await entry.pc.addIceCandidate(candidate)
          } catch {
            // Ignore incompatible/mDNS ICE candidate
          }
        }

        if (entry.videoSender != null) {
          await applySenderEncodingPreset(entry.videoSender, preset)
        }
        if (entry.audioSender != null) {
          await applyAudioSenderBitrate(entry.audioSender, preset.audioBitrate)
        }
      } catch {
        // Ignore stale answers during renegotiation
      }
    } else if (msg.type === 'ice') {
      if (msg.sessionId !== entry.sessionId) return
      if (entry.remoteDescSet) {
        try {
          await entry.pc.addIceCandidate(msg.candidate)
        } catch {
          // Ignore stale ICE
        }
      } else {
        entry.pendingIce.push(msg.candidate)
      }
    } else if (msg.type === 'viewer-left') {
      entry.dc?.close()
      entry.pc.close()
      this.peers.delete(fromPeerId)
      this.emitViewers()
    }
  }

  private async createPeerForViewer (viewerId: string): Promise<void> {
    this.creatingPeers.add(viewerId)
    try {
      const iceServers = await resolveIceServers(this.customTurn, null, { roomId: this.roomId })
      if (this.closed) return

      const existing = this.peers.get(viewerId)
      if (existing != null) {
        existing.dc?.close()
        existing.pc.close()
        this.peers.delete(viewerId)
      }

      const sessionId = crypto.randomUUID().slice(0, 12)
      const relayIceServers = extractRelayIceServers(iceServers)
      const pc = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require'
      })

      const videoTrack = this.stream.getVideoTracks()[0] ?? null
      const audioTrack = this.stream.getAudioTracks()[0] ?? null

      let videoSender: RTCRtpSender | null = null
      let audioSender: RTCRtpSender | null = null

      if (videoTrack != null) {
        const transceiver = pc.addTransceiver(videoTrack, {
          direction: 'sendonly',
          streams: [this.stream]
        })
        applyCodecPreferences(transceiver, this.preferredCodec)
        videoSender = transceiver.sender
      }

      if (audioTrack != null) {
        const audioTransceiver = pc.addTransceiver(audioTrack, {
          direction: 'sendonly',
          streams: [this.stream]
        })
        audioSender = audioTransceiver.sender
      }

      const dc = pc.createDataChannel('cinema-control', { ordered: true })

      const entry: ViewerPeerEntry = {
        viewerId,
        sessionId,
        createdAt: Date.now(),
        pc,
        dc,
        videoSender,
        audioSender,
        relayIceServers,
        pendingIce: [],
        remoteDescSet: false,
        lastBytesSent: 0,
        lastAudioBytesSent: 0,
        lastStatsTs: 0,
        lastSourceHeight: videoTrack?.getSettings().height ?? 0,
        restartingIce: false,
        viewerTelemetry: null,
        hostTelemetry: null
      }

      dc.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as ControlChannelMessage
          if (parsed.type === 'event') {
            this.callbacks.onCinemaEvent?.(parsed.event)
          } else if (parsed.type === 'viewer-telemetry') {
            entry.viewerTelemetry = parsed.telemetry
            this.emitViewers()
          } else if (parsed.type === 'request-preset' && parsed.presetId in STREAM_QUALITY_PRESETS) {
            this.callbacks.onPresetChange?.(parsed.presetId)
            void this.updatePreset(parsed.presetId)
          }
        } catch {
          // Ignore malformed control payload
        }
      })

      pc.addEventListener('icecandidate', (ev) => {
        if (ev.candidate != null && !this.closed) {
          void this.signaling.send(
            { type: 'ice', sessionId: entry.sessionId, candidate: ev.candidate.toJSON() },
            viewerId
          )
        }
      })

      pc.addEventListener('connectionstatechange', () => {
        this.emitViewers()
        if (pc.connectionState === 'connected' && !this.closed) {
          const preset = STREAM_QUALITY_PRESETS[this.presetId]
          if (entry.videoSender != null) {
            void applySenderEncodingPreset(entry.videoSender, preset)
          }
          if (entry.audioSender != null) {
            void applyAudioSenderBitrate(entry.audioSender, preset.audioBitrate)
          }
        } else if (pc.connectionState === 'failed' && !entry.restartingIce && !this.closed) {
          entry.restartingIce = true
          void this.sendOffer(entry, true)
        } else if (pc.connectionState === 'closed') {
          this.peers.delete(viewerId)
          this.emitViewers()
        }
      })

      this.peers.set(viewerId, entry)
      this.emitViewers()
      await this.sendOffer(entry, false)
    } finally {
      this.creatingPeers.delete(viewerId)
    }
  }

  private async sendOffer (entry: ViewerPeerEntry, iceRestart: boolean): Promise<void> {
    if (this.closed) return
    const preset = STREAM_QUALITY_PRESETS[this.presetId]
    const offer = await entry.pc.createOffer({ iceRestart })
    const rawSdp = offer.sdp ?? ''
    const tunedSdp = tuneSdpForCinema(rawSdp, preset)

    let effectiveSdp = tunedSdp
    try {
      await entry.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp })
    } catch {
      effectiveSdp = rawSdp
      await entry.pc.setLocalDescription(offer)
    }

    await this.signaling.send(
      {
        type: 'offer',
        sessionId: entry.sessionId,
        sdp: effectiveSdp,
        presetId: this.presetId,
        ...(this.customTurn != null ? { turnConfig: this.customTurn } : {}),
        ...(entry.relayIceServers.length > 0 ? { turnServers: entry.relayIceServers } : {})
      },
      entry.viewerId
    )
  }

  private emitViewers (): void {
    const list: HostViewerInfo[] = Array.from(this.peers.values()).map((p) => ({
      viewerId: p.viewerId,
      state: p.pc.connectionState,
      telemetry: p.viewerTelemetry ?? p.hostTelemetry
    }))
    this.callbacks.onViewersChange?.(list)
  }

  private async collectStats (): Promise<void> {
    if (this.closed) return

    let primaryTelemetry: StreamTelemetry | null = null

    for (const entry of this.peers.values()) {
      if (entry.pc.connectionState !== 'connected') continue

      const currentSourceHeight = entry.videoSender?.track?.getSettings().height ?? 0
      if (currentSourceHeight > 0 && currentSourceHeight !== entry.lastSourceHeight) {
        entry.lastSourceHeight = currentSourceHeight
        if (entry.videoSender != null) {
          void applySenderEncodingPreset(entry.videoSender, STREAM_QUALITY_PRESETS[this.presetId])
        }
      }

      try {
        const stats = await entry.pc.getStats()
        const codecs = new Map<string, string>()
        const localCandidates = new Map<string, string>()

        let width = 0
        let height = 0
        let fps = 0
        let videoBytes = 0
        let audioBytes = 0
        let codecId = ''
        let qualityLimitation = 'none'
        let rttMs: number | null = null
        let routeType: StreamTelemetry['routeType'] = 'Conectando'
        let nowTs = 0

        stats.forEach((report: Record<string, unknown>) => {
          const reportId = typeof report.id === 'string' ? report.id : ''
          if (report.type === 'codec' && reportId !== '') {
            const mime = (report.mimeType as string | undefined) ?? ''
            codecs.set(reportId, mime.replace(/^video\//i, '').replace(/^audio\//i, '').toUpperCase())
          } else if (report.type === 'local-candidate' && reportId !== '') {
            localCandidates.set(reportId, (report.candidateType as string | undefined) ?? '')
          }
        })

        stats.forEach((report) => {
          if (report.type === 'outbound-rtp' && report.kind === 'video') {
            width = (report.frameWidth as number | undefined) ?? width
            height = (report.frameHeight as number | undefined) ?? height
            fps = Math.round((report.framesPerSecond as number | undefined) ?? fps)
            videoBytes = (report.bytesSent as number | undefined) ?? videoBytes
            codecId = (report.codecId as string | undefined) ?? codecId
            qualityLimitation = (report.qualityLimitationReason as string | undefined) ?? 'none'
            nowTs = report.timestamp
          } else if (report.type === 'outbound-rtp' && report.kind === 'audio') {
            audioBytes = (report.bytesSent as number | undefined) ?? audioBytes
          } else if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated === true) {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000)
            }
            const localType = localCandidates.get(report.localCandidateId as string)
            routeType = classifyRoute(localType)
          }
        })

        let videoMbps = 0
        let audioKbps = 0
        if (entry.lastStatsTs > 0 && nowTs > entry.lastStatsTs) {
          const dtSec = (nowTs - entry.lastStatsTs) / 1000
          videoMbps = Math.max(0, ((videoBytes - entry.lastBytesSent) * 8) / dtSec / 1_000_000)
          audioKbps = Math.max(0, ((audioBytes - entry.lastAudioBytesSent) * 8) / dtSec / 1000)
        }

        entry.lastBytesSent = videoBytes
        entry.lastAudioBytesSent = audioBytes
        entry.lastStatsTs = nowTs

        entry.hostTelemetry = {
          width,
          height,
          fps,
          videoBitrateMbps: Number(videoMbps.toFixed(2)),
          audioBitrateKbps: Math.round(audioKbps),
          rttMs,
          packetLossPct: entry.viewerTelemetry?.packetLossPct ?? 0,
          codec: codecs.get(codecId) ?? '—',
          routeType,
          qualityLimitation
        }

        if (primaryTelemetry == null) {
          primaryTelemetry = entry.hostTelemetry
        }
      } catch {
        // Ignore transient stats errors
      }
    }

    this.callbacks.onHostTelemetry?.(primaryTelemetry)
    this.emitViewers()
  }
}

export type ViewerConnectionPhase =
  | 'connecting-signaling'
  | 'waiting-host'
  | 'negotiating'
  | 'live'
  | 'reconnecting'
  | 'host-ended'
  | 'error'

export interface CinemaViewerCallbacks {
  onPhaseChange?: (phase: ViewerConnectionPhase) => void
  onErrorDetail?: (detail: string | null) => void
  onStream?: (stream: MediaStream) => void
  onTelemetry?: (telemetry: StreamTelemetry) => void
  onCinemaEvent?: (event: CinemaChatEvent) => void
  onPresetLabel?: (presetId: StreamQualityPresetId) => void
}

export class CinemaViewerSession {
  private readonly signaling: EncryptedMqttSignaling<SignalMessage>
  private readonly callbacks: CinemaViewerCallbacks
  private readonly customTurn?: CustomTurnConfig | null
  private pc: RTCPeerConnection | null = null
  private dc: RTCDataChannel | null = null
  private hostPeerId: string | null = null
  private currentSessionId: string | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private remoteDescSet = false
  private remoteStream = new MediaStream()
  private jitterBufferMs: number
  private joinAnnounceTimer: ReturnType<typeof setInterval> | null = null
  private iceWatchdogTimer: ReturnType<typeof setTimeout> | null = null
  private statsInterval: ReturnType<typeof setInterval> | null = null
  private lastVideoBytes = 0
  private lastAudioBytes = 0
  private lastPacketsReceived = 0
  private lastPacketsLost = 0
  private lastStatsTs = 0
  private closed = false

  constructor (params: {
    roomId: string
    secretKey: string
    jitterBufferMs?: number
    customTurn?: CustomTurnConfig | null
    callbacks: CinemaViewerCallbacks
  }) {
    this.callbacks = params.callbacks
    this.jitterBufferMs = params.jitterBufferMs ?? 300
    this.customTurn = params.customTurn

    this.signaling = new EncryptedMqttSignaling<SignalMessage>({
      roomId: params.roomId,
      secretKey: params.secretKey,
      peerId: `viewer-${crypto.randomUUID().slice(0, 8)}`,
      onStatusChange: (status) => {
        if (this.closed) return
        if (status === 'connected' && this.pc == null) {
          this.callbacks.onPhaseChange?.('waiting-host')
          if (this.joinAnnounceTimer == null) {
            this.startJoinAnnouncements()
          }
        } else if (status === 'connecting' && this.pc == null) {
          this.callbacks.onPhaseChange?.('connecting-signaling')
        }
      },
      onMessage: (msg, fromPeerId) => {
        void this.handleSignal(msg, fromPeerId)
      }
    })
  }

  start (): void {
    this.closed = false
    this.callbacks.onPhaseChange?.('connecting-signaling')
    this.signaling.connect()
    this.statsInterval = setInterval(() => {
      void this.collectStats()
    }, 1500)
  }

  setJitterBufferMs (targetMs: number): void {
    this.jitterBufferMs = targetMs
    if (this.pc != null) {
      applyReceiverJitterBuffer(this.pc, targetMs)
    }
  }

  requestPreset (presetId: StreamQualityPresetId): void {
    if (this.dc?.readyState === 'open') {
      const msg: ControlChannelMessage = { type: 'request-preset', presetId }
      this.dc.send(JSON.stringify(msg))
    }
  }

  sendCinemaEvent (kind: CinemaChatEvent['kind'], text: string): CinemaChatEvent {
    const event: CinemaChatEvent = {
      id: crypto.randomUUID(),
      sender: 'viewer',
      kind,
      text,
      timestamp: Date.now()
    }

    if (this.dc?.readyState === 'open') {
      const msg: ControlChannelMessage = { type: 'event', event }
      this.dc.send(JSON.stringify(msg))
    }

    return event
  }

  reconnect (): void {
    this.cleanupPeer()
    this.callbacks.onErrorDetail?.(null)
    this.callbacks.onPhaseChange?.('waiting-host')
    this.startJoinAnnouncements()
  }

  async stop (): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.stopJoinAnnouncements()
    this.clearIceWatchdog()

    if (this.statsInterval != null) {
      clearInterval(this.statsInterval)
      this.statsInterval = null
    }

    if (this.hostPeerId != null) {
      try {
        await this.signaling.send({ type: 'viewer-left' }, this.hostPeerId)
      } catch {
        // Best effort
      }
    }

    this.cleanupPeer()
    this.signaling.close()
  }

  private startJoinAnnouncements (): void {
    this.stopJoinAnnouncements()
    void this.signaling.send({ type: 'viewer-join' })
    this.joinAnnounceTimer = setInterval(() => {
      if (this.closed) return
      if (this.pc == null || this.pc.connectionState === 'failed') {
        void this.signaling.send({ type: 'viewer-join' })
      }
    }, 6000)
  }

  private stopJoinAnnouncements (): void {
    if (this.joinAnnounceTimer != null) {
      clearInterval(this.joinAnnounceTimer)
      this.joinAnnounceTimer = null
    }
  }

  private clearIceWatchdog (): void {
    if (this.iceWatchdogTimer != null) {
      clearTimeout(this.iceWatchdogTimer)
      this.iceWatchdogTimer = null
    }
  }

  private cleanupPeer (): void {
    this.clearIceWatchdog()
    this.dc?.close()
    this.dc = null
    this.pc?.close()
    this.pc = null
    this.currentSessionId = null
    this.remoteDescSet = false
    this.pendingIce = []
    this.remoteStream = new MediaStream()
    this.lastVideoBytes = 0
    this.lastAudioBytes = 0
    this.lastPacketsReceived = 0
    this.lastPacketsLost = 0
    this.lastStatsTs = 0
  }

  private async handleSignal (msg: SignalMessage, fromPeerId: string): Promise<void> {
    if (this.closed) return

    if (msg.type === 'host-ended') {
      this.stopJoinAnnouncements()
      this.cleanupPeer()
      this.callbacks.onPhaseChange?.('host-ended')
      return
    }

    if (msg.type === 'offer') {
      this.hostPeerId = fromPeerId
      this.callbacks.onPresetLabel?.(msg.presetId)
      const preset = STREAM_QUALITY_PRESETS[msg.presetId] ?? STREAM_QUALITY_PRESETS['mobile-600p']

      // Always create a fresh PC when receiving a brand-new Host sessionId
      if (
        this.pc == null ||
        this.pc.signalingState === 'closed' ||
        this.currentSessionId !== msg.sessionId
      ) {
        this.callbacks.onPhaseChange?.('negotiating')
        await this.createPeerConnection(fromPeerId, msg.sessionId, msg.turnConfig, msg.turnServers)
      }

      if (this.pc == null || this.currentSessionId !== msg.sessionId) return

      try {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp })
        this.remoteDescSet = true

        for (const candidate of this.pendingIce.splice(0)) {
          try {
            await this.pc.addIceCandidate(candidate)
          } catch {
            // Ignore incompatible/mDNS ICE candidate
          }
        }

        const answer = await this.pc.createAnswer()
        const rawAnswerSdp = answer.sdp ?? ''
        const tunedAnswerSdp = tuneSdpForCinema(rawAnswerSdp, preset)

        let effectiveAnswerSdp = tunedAnswerSdp
        try {
          await this.pc.setLocalDescription({ type: 'answer', sdp: tunedAnswerSdp })
        } catch {
          // Safari/Firefox strict SDP fallback: use unmodified answer
          effectiveAnswerSdp = rawAnswerSdp
          await this.pc.setLocalDescription(answer)
        }

        applyReceiverJitterBuffer(this.pc, this.jitterBufferMs)

        await this.signaling.send(
          { type: 'answer', sessionId: msg.sessionId, sdp: effectiveAnswerSdp },
          fromPeerId
        )
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Error de negociación WebRTC'
        this.callbacks.onErrorDetail?.(reason)
        this.callbacks.onPhaseChange?.('error')
      }
      return
    }

    if (msg.type === 'ice') {
      if (this.currentSessionId != null && msg.sessionId !== this.currentSessionId) {
        return
      }
      if (this.pc != null && this.remoteDescSet) {
        try {
          await this.pc.addIceCandidate(msg.candidate)
        } catch {
          // Ignore stale ICE
        }
      } else {
        this.pendingIce.push(msg.candidate)
      }
    }
  }

  private async createPeerConnection (
    hostId: string,
    sessionId: string,
    hostTurn?: CustomTurnConfig | null,
    hostTurnServers?: RTCIceServer[]
  ): Promise<void> {
    this.cleanupPeer()
    this.currentSessionId = sessionId

    const effectiveTurn = this.customTurn ?? hostTurn ?? null
    const iceServers = await resolveIceServers(effectiveTurn, hostTurnServers)
    if (this.closed || this.currentSessionId !== sessionId) return

    const pc = new RTCPeerConnection({
      iceServers,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require'
    })

    this.pc = pc

    // Warn clearly if P2P ICE is blocked by strict ISP CGNAT after 15 seconds
    this.iceWatchdogTimer = setTimeout(() => {
      if (this.closed || this.pc !== pc) return
      if (pc.connectionState !== 'connected') {
        this.callbacks.onErrorDetail?.(
          'La conexión P2P directa está tardando (posible CGNAT entre operadoras). Si no conecta, configura un servidor TURN gratuito en el panel del anfitrión.'
        )
      }
    }, 15_000)

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate != null && !this.closed && this.currentSessionId === sessionId) {
        void this.signaling.send(
          { type: 'ice', sessionId, candidate: ev.candidate.toJSON() },
          hostId
        )
      }
    })

    pc.addEventListener('track', (ev) => {
      if (ev.streams[0] != null) {
        this.remoteStream = ev.streams[0]
      } else {
        this.remoteStream.addTrack(ev.track)
      }
      applyReceiverJitterBuffer(pc, this.jitterBufferMs)
      this.callbacks.onStream?.(this.remoteStream)
    })

    pc.addEventListener('datachannel', (ev) => {
      this.dc = ev.channel
      this.dc.addEventListener('message', (msgEv) => {
        try {
          const parsed = JSON.parse(String(msgEv.data)) as ControlChannelMessage
          if (parsed.type === 'event') {
            this.callbacks.onCinemaEvent?.(parsed.event)
          } else if (parsed.type === 'preset-updated') {
            this.callbacks.onPresetLabel?.(parsed.presetId)
          }
        } catch {
          // Ignore malformed data channel messages
        }
      })
    })

    pc.addEventListener('connectionstatechange', () => {
      if (this.closed || this.pc !== pc) return
      if (pc.connectionState === 'connected') {
        this.stopJoinAnnouncements()
        this.clearIceWatchdog()
        this.callbacks.onErrorDetail?.(null)
        applyReceiverJitterBuffer(pc, this.jitterBufferMs)
        this.callbacks.onPhaseChange?.('live')
      } else if (pc.connectionState === 'disconnected') {
        this.callbacks.onPhaseChange?.('reconnecting')
      } else if (pc.connectionState === 'failed') {
        this.callbacks.onErrorDetail?.(
          'Conexión P2P bloqueada por NAT/Firewall de la red. Reintentando... (si persiste, agrega un servidor TURN gratuito en el panel del anfitrión).'
        )
        this.callbacks.onPhaseChange?.('reconnecting')
        this.startJoinAnnouncements()
      }
    })
  }

  private async collectStats (): Promise<void> {
    if (this.closed || this.pc == null || this.pc.connectionState !== 'connected') {
      return
    }

    try {
      const stats = await this.pc.getStats()
      const codecs = new Map<string, string>()
      const localCandidates = new Map<string, string>()

      let width = 0
      let height = 0
      let fps = 0
      let videoBytes = 0
      let audioBytes = 0
      let packetsReceived = 0
      let packetsLost = 0
      let codecId = ''
      let rttMs: number | null = null
      let routeType: StreamTelemetry['routeType'] = 'Conectando'
      let nowTs = 0

      stats.forEach((report: Record<string, unknown>) => {
        const reportId = typeof report.id === 'string' ? report.id : ''
        if (report.type === 'codec' && reportId !== '') {
          const mime = (report.mimeType as string | undefined) ?? ''
          codecs.set(reportId, mime.replace(/^video\//i, '').replace(/^audio\//i, '').toUpperCase())
        } else if (report.type === 'local-candidate' && reportId !== '') {
          localCandidates.set(reportId, (report.candidateType as string | undefined) ?? '')
        }
      })

      stats.forEach((report) => {
        if (report.type === 'inbound-rtp' && report.kind === 'video') {
          width = (report.frameWidth as number | undefined) ?? width
          height = (report.frameHeight as number | undefined) ?? height
          fps = Math.round((report.framesPerSecond as number | undefined) ?? fps)
          videoBytes = (report.bytesReceived as number | undefined) ?? videoBytes
          packetsReceived = (report.packetsReceived as number | undefined) ?? packetsReceived
          packetsLost = (report.packetsLost as number | undefined) ?? packetsLost
          codecId = (report.codecId as string | undefined) ?? codecId
          nowTs = report.timestamp
        } else if (report.type === 'inbound-rtp' && report.kind === 'audio') {
          audioBytes = (report.bytesReceived as number | undefined) ?? audioBytes
        } else if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated === true) {
          if (typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000)
          }
          const localType = localCandidates.get(report.localCandidateId as string)
          routeType = classifyRoute(localType)
        }
      })

      let videoMbps = 0
      let audioKbps = 0
      let packetLossPct = 0

      if (this.lastStatsTs > 0 && nowTs > this.lastStatsTs) {
        const dtSec = (nowTs - this.lastStatsTs) / 1000
        videoMbps = Math.max(0, ((videoBytes - this.lastVideoBytes) * 8) / dtSec / 1_000_000)
        audioKbps = Math.max(0, ((audioBytes - this.lastAudioBytes) * 8) / dtSec / 1000)
        const dRecv = Math.max(0, packetsReceived - this.lastPacketsReceived)
        const dLost = Math.max(0, packetsLost - this.lastPacketsLost)
        const total = dRecv + dLost
        if (total > 0) {
          packetLossPct = Number(((dLost / total) * 100).toFixed(1))
        }
      }

      this.lastVideoBytes = videoBytes
      this.lastAudioBytes = audioBytes
      this.lastPacketsReceived = packetsReceived
      this.lastPacketsLost = packetsLost
      this.lastStatsTs = nowTs

      const telemetry: StreamTelemetry = {
        ...emptyTelemetry(),
        width,
        height,
        fps,
        videoBitrateMbps: Number(videoMbps.toFixed(2)),
        audioBitrateKbps: Math.round(audioKbps),
        rttMs,
        packetLossPct,
        codec: codecs.get(codecId) ?? '—',
        routeType
      }

      this.callbacks.onTelemetry?.(telemetry)

      if (this.dc?.readyState === 'open') {
        const msg: ControlChannelMessage = { type: 'viewer-telemetry', telemetry }
        this.dc.send(JSON.stringify(msg))
      }
    } catch {
      // Ignore transient stats errors
    }
  }
}
