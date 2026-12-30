import { decryptSignalPayload, encryptSignalPayload } from './crypto.util'

const DEFAULT_MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
]

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

const encodeRemainingLength = (length: number): Uint8Array => {
  const bytes: number[] = []
  let x = length
  do {
    let encodedByte = x % 128
    x = Math.floor(x / 128)
    if (x > 0) {
      encodedByte |= 0x80
    }
    bytes.push(encodedByte)
  } while (x > 0)
  return new Uint8Array(bytes)
}

const encodeMqttString = (value: string): Uint8Array => {
  const bytes = textEncoder.encode(value)
  const out = new Uint8Array(2 + bytes.length)
  out[0] = (bytes.length >> 8) & 0xff
  out[1] = bytes.length & 0xff
  out.set(bytes, 2)
  return out
}

const concatBytes = (...arrays: Uint8Array[]): Uint8Array => {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const arr of arrays) {
    result.set(arr, offset)
    offset += arr.length
  }
  return result
}

const buildConnectPacket = (clientId: string): Uint8Array => {
  const protocolName = encodeMqttString('MQTT')
  const variableHeader = concatBytes(
    protocolName,
    new Uint8Array([0x04, 0x02, 0x00, 0x3c]) // MQTT 3.1.1, CleanSession=1, KeepAlive=60s
  )
  const payload = encodeMqttString(clientId)
  const remaining = encodeRemainingLength(variableHeader.length + payload.length)
  return concatBytes(new Uint8Array([0x10]), remaining, variableHeader, payload)
}

const buildSubscribePacket = (packetId: number, topic: string): Uint8Array => {
  const header = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])
  const topicBytes = encodeMqttString(topic)
  const qos = new Uint8Array([0x00])
  const remaining = encodeRemainingLength(header.length + topicBytes.length + qos.length)
  return concatBytes(new Uint8Array([0x82]), remaining, header, topicBytes, qos)
}

const buildPublishPacket = (topic: string, payloadText: string): Uint8Array => {
  const topicBytes = encodeMqttString(topic)
  const payloadBytes = textEncoder.encode(payloadText)
  const remaining = encodeRemainingLength(topicBytes.length + payloadBytes.length)
  return concatBytes(new Uint8Array([0x30]), remaining, topicBytes, payloadBytes)
}

const PINGREQ_PACKET = new Uint8Array([0xc0, 0x00])

interface WireEnvelope<T> {
  mid: string
  from: string
  to?: string
  data: T
}

interface BrokerConnection {
  url: string
  ws: WebSocket | null
  ready: boolean
  buffer: Uint8Array
  pingTimer: ReturnType<typeof setInterval> | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
}

export type SignalingStatus = 'connecting' | 'connected' | 'disconnected'

export interface SignalingClientOptions<T> {
  roomId: string
  secretKey: string
  peerId: string
  brokers?: string[]
  onMessage: (data: T, fromPeerId: string) => void
  onStatusChange?: (status: SignalingStatus, connectedBrokers: number) => void
}

/**
 * Zero-dependency E2E-encrypted WebRTC signaling client using redundant public
 * MQTT-over-WSS relays so shareable links work out-of-the-box on static hosting
 * (Vercel / Netlify / localhost) without requiring a dedicated signaling server.
 */
export class EncryptedMqttSignaling<T> {
  private readonly topic: string
  private readonly secretKey: string
  private readonly peerId: string
  private readonly onMessage: (data: T, fromPeerId: string) => void
  private readonly onStatusChange?: (status: SignalingStatus, connectedBrokers: number) => void
  private readonly connections: BrokerConnection[] = []
  private readonly seenMessageIds = new Set<string>()
  private readonly pendingOutbox: string[] = []
  private closed = false

  constructor (options: SignalingClientOptions<T>) {
    this.topic = `webcapture/cinema/v1/${options.roomId}`
    this.secretKey = options.secretKey
    this.peerId = options.peerId
    this.onMessage = options.onMessage
    this.onStatusChange = options.onStatusChange

    const brokerUrls = options.brokers ?? DEFAULT_MQTT_BROKERS
    for (const url of brokerUrls) {
      this.connections.push({
        url,
        ws: null,
        ready: false,
        buffer: new Uint8Array(0),
        pingTimer: null,
        reconnectTimer: null
      })
    }
  }

  connect (): void {
    this.closed = false
    this.notifyStatus()
    for (const conn of this.connections) {
      this.openBroker(conn)
    }
  }

  async send (data: T, targetPeerId?: string): Promise<void> {
    if (this.closed) return

    const envelope: WireEnvelope<T> = {
      mid: `${this.peerId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      from: this.peerId,
      ...(targetPeerId != null ? { to: targetPeerId } : {}),
      data
    }

    this.trackSeen(envelope.mid)
    const encrypted = await encryptSignalPayload(this.secretKey, envelope)
    const packet = buildPublishPacket(this.topic, encrypted)

    let sentToAtLeastOne = false
    for (const conn of this.connections) {
      if (conn.ready && conn.ws != null && conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.send(packet)
        sentToAtLeastOne = true
      }
    }

    if (!sentToAtLeastOne) {
      this.pendingOutbox.push(encrypted)
      if (this.pendingOutbox.length > 50) {
        this.pendingOutbox.shift()
      }
    }
  }

  close (): void {
    this.closed = true
    for (const conn of this.connections) {
      conn.ready = false
      if (conn.pingTimer != null) clearInterval(conn.pingTimer)
      if (conn.reconnectTimer != null) clearTimeout(conn.reconnectTimer)
      conn.pingTimer = null
      conn.reconnectTimer = null
      if (conn.ws != null) {
        try {
          conn.ws.close()
        } catch {
          // Ignore close errors
        }
        conn.ws = null
      }
    }
    this.pendingOutbox.length = 0
    this.notifyStatus()
  }

  private openBroker (conn: BrokerConnection): void {
    if (this.closed) return
    if (conn.reconnectTimer != null) {
      clearTimeout(conn.reconnectTimer)
      conn.reconnectTimer = null
    }

    try {
      const ws = new WebSocket(conn.url, ['mqtt'])
      ws.binaryType = 'arraybuffer'
      conn.ws = ws
      conn.ready = false
      conn.buffer = new Uint8Array(0)

      ws.addEventListener('open', () => {
        if (this.closed) {
          ws.close()
          return
        }
        const clientId = `wc_${this.peerId.slice(0, 8)}_${Math.random().toString(36).slice(2, 6)}`
        ws.send(buildConnectPacket(clientId))
      })

      ws.addEventListener('message', (event) => {
        if (this.closed) return
        if (event.data instanceof ArrayBuffer) {
          this.handleIncomingBytes(conn, new Uint8Array(event.data))
        }
      })

      const scheduleReconnect = () => {
        conn.ready = false
        if (conn.pingTimer != null) {
          clearInterval(conn.pingTimer)
          conn.pingTimer = null
        }
        this.notifyStatus()
        if (!this.closed && conn.reconnectTimer == null) {
          conn.reconnectTimer = setTimeout(() => {
            conn.reconnectTimer = null
            this.openBroker(conn)
          }, 3000)
        }
      }

      ws.addEventListener('close', scheduleReconnect)
      ws.addEventListener('error', scheduleReconnect)
    } catch {
      if (!this.closed && conn.reconnectTimer == null) {
        conn.reconnectTimer = setTimeout(() => {
          conn.reconnectTimer = null
          this.openBroker(conn)
        }, 4000)
      }
    }
  }

  private handleIncomingBytes (conn: BrokerConnection, chunk: Uint8Array): void {
    conn.buffer = concatBytes(conn.buffer, chunk)

    while (conn.buffer.length >= 2) {
      const packetType = conn.buffer[0] >> 4
      const flags = conn.buffer[0] & 0x0f

      // Decode MQTT variable-length remaining length
      let multiplier = 1
      let remainingLength = 0
      let offset = 1
      let completeLength = false

      while (offset < conn.buffer.length && offset <= 4) {
        const encodedByte = conn.buffer[offset]
        remainingLength += (encodedByte & 0x7f) * multiplier
        offset++
        if ((encodedByte & 0x80) === 0) {
          completeLength = true
          break
        }
        multiplier *= 128
      }

      if (!completeLength) return
      const totalPacketLength = offset + remainingLength
      if (conn.buffer.length < totalPacketLength) return

      const body = conn.buffer.subarray(offset, totalPacketLength)
      conn.buffer = conn.buffer.subarray(totalPacketLength)

      if (packetType === 2) {
        // CONNACK
        const returnCode = body[1] ?? 1
        if (returnCode === 0 && conn.ws?.readyState === WebSocket.OPEN) {
          conn.ws.send(buildSubscribePacket(1, this.topic))
          if (conn.pingTimer != null) clearInterval(conn.pingTimer)
          conn.pingTimer = setInterval(() => {
            if (conn.ws?.readyState === WebSocket.OPEN) {
              conn.ws.send(PINGREQ_PACKET)
            }
          }, 25_000)
        }
      } else if (packetType === 9) {
        // SUBACK
        conn.ready = true
        this.notifyStatus()
        this.flushOutbox(conn)
      } else if (packetType === 3) {
        // PUBLISH
        this.handlePublishPacket(flags, body)
      }
    }
  }

  private handlePublishPacket (flags: number, body: Uint8Array): void {
    if (body.length < 2) return
    const topicLength = (body[0] << 8) | body[1]
    const qos = (flags >> 1) & 0x03
    const payloadOffset = 2 + topicLength + (qos > 0 ? 2 : 0)
    if (payloadOffset > body.length) return

    const rawPayload = textDecoder.decode(body.subarray(payloadOffset))
    void decryptSignalPayload<WireEnvelope<T>>(this.secretKey, rawPayload).then((envelope) => {
      if (envelope?.mid == null || envelope.from == null) return
      if (envelope.from === this.peerId) return
      if (envelope.to != null && envelope.to !== this.peerId) return
      if (this.seenMessageIds.has(envelope.mid)) return

      this.trackSeen(envelope.mid)
      this.onMessage(envelope.data, envelope.from)
    })
  }

  private flushOutbox (conn: BrokerConnection): void {
    if (!conn.ready || conn.ws?.readyState !== WebSocket.OPEN) return
    if (this.pendingOutbox.length === 0) return

    const queued = this.pendingOutbox.splice(0, this.pendingOutbox.length)
    for (const encrypted of queued) {
      conn.ws.send(buildPublishPacket(this.topic, encrypted))
    }
  }

  private trackSeen (mid: string): void {
    this.seenMessageIds.add(mid)
    if (this.seenMessageIds.size > 400) {
      const oldest = this.seenMessageIds.values().next().value as string | undefined
      if (oldest != null) {
        this.seenMessageIds.delete(oldest)
      }
    }
  }

  private notifyStatus (): void {
    const readyCount = this.connections.filter((c) => c.ready).length
    const status: SignalingStatus = this.closed
      ? 'disconnected'
      : readyCount > 0
        ? 'connected'
        : 'connecting'
    this.onStatusChange?.(status, readyCount)
  }
}
