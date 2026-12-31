import crypto from 'node:crypto'

/**
 * Vercel Serverless Function: POST /api/turn (also supports GET for status check)
 *
 * Generates short-lived, room-scoped WebRTC TURN credentials server-side so secret
 * API tokens never touch the browser and strangers cannot abuse your monthly quota.
 *
 * Optional Security Lock (Recommended):
 *   TURN_ACCESS_PIN — Secret passcode known only by the Host. When set, /api/turn
 *   rejects unauthenticated requests with 401. The Host enters the PIN once on their
 *   device, receives a 4-hour ephemeral credential tagged with the roomId, and forwards
 *   it to their room's viewer inside the AES-256-GCM encrypted WebRTC offer.
 *
 * Supported TURN Providers:
 *   1. Cloudflare Realtime TURN (1,000 GB/month free tier):
 *        CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
 *   2. Metered TURN (20 GB/month free, no credit card):
 *        METERED_CREDENTIALS_URL (or METERED_DOMAIN / METERED_APP_NAME + METERED_API_KEY)
 *   3. Generic static TURN:
 *        TURN_URLS (+ TURN_USERNAME + TURN_CREDENTIAL)
 */

const TURN_CREDENTIAL_TTL_SECONDS = 14_400 // 4 hours per room session

const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a), 'utf8')
  const bufB = Buffer.from(String(b), 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

const sanitizeRoomId = (raw) => {
  if (typeof raw !== 'string') return undefined
  const clean = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
  return clean !== '' ? clean : undefined
}

const normalizeIceServers = (raw) => {
  if (raw == null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list.filter((entry) => {
    if (entry == null || typeof entry !== 'object') return false
    const urls = entry.urls
    return (typeof urls === 'string' && urls.trim() !== '') || (Array.isArray(urls) && urls.length > 0)
  })
}

const getConfiguredProviderName = () => {
  if (process.env.CLOUDFLARE_TURN_KEY_ID?.trim() && process.env.CLOUDFLARE_TURN_API_TOKEN?.trim()) {
    return 'cloudflare'
  }
  if (
    process.env.METERED_CREDENTIALS_URL?.trim() ||
    ((process.env.METERED_DOMAIN ?? process.env.METERED_APP_NAME)?.trim() && process.env.METERED_API_KEY?.trim())
  ) {
    return 'metered'
  }
  if (process.env.TURN_URLS?.trim()) {
    return 'static'
  }
  return 'none'
}

const fetchCloudflareTurn = async (roomId) => {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim()
  const apiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim().replace(/^Bearer\s+/i, '')
  if (!keyId || !apiToken) return null

  const payload = {
    ttl: TURN_CREDENTIAL_TTL_SECONDS,
    ...(roomId ? { customIdentifier: roomId } : {})
  }

  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  )

  if (!response.ok) {
    let detail = ''
    try {
      const errText = await response.text()
      detail = errText.slice(0, 140)
    } catch {}
    throw new Error(`Cloudflare TURN error (${response.status})${detail ? `: ${detail}` : ''}`)
  }

  const data = await response.json()
  const iceServers = normalizeIceServers(data?.iceServers)
  if (iceServers.length === 0) return null
  return { provider: 'cloudflare', iceServers, ttlSeconds: TURN_CREDENTIAL_TTL_SECONDS }
}

const fetchMeteredTurn = async () => {
  const fullUrl = process.env.METERED_CREDENTIALS_URL?.trim()
  let endpoint = ''

  if (fullUrl) {
    endpoint = fullUrl
  } else {
    const rawDomain = (process.env.METERED_DOMAIN ?? process.env.METERED_APP_NAME ?? '').trim()
    const apiKey = process.env.METERED_API_KEY?.trim()
    if (!rawDomain || !apiKey) return null

    const cleanHost = rawDomain
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
    const host = cleanHost.includes('.') ? cleanHost : `${cleanHost}.metered.live`
    endpoint = `https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`
  }

  const response = await fetch(endpoint, { method: 'GET' })
  if (!response.ok) {
    throw new Error(`Metered TURN error (${response.status})`)
  }

  const data = await response.json()
  const iceServers = normalizeIceServers(data?.iceServers ?? data)
  if (iceServers.length === 0) return null
  return { provider: 'metered', iceServers }
}

const getStaticTurn = () => {
  const rawUrls = process.env.TURN_URLS?.trim()
  if (!rawUrls) return null

  const urls = rawUrls.split(',').map((u) => u.trim()).filter(Boolean)
  if (urls.length === 0) return null

  const username = process.env.TURN_USERNAME?.trim()
  const credential = process.env.TURN_CREDENTIAL?.trim()

  return {
    provider: 'static',
    iceServers: [
      {
        urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {})
      }
    ]
  }
}

export default async function handler (req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const configuredProvider = getConfiguredProviderName()
  const requiredPin = process.env.TURN_ACCESS_PIN?.trim() ?? ''
  const pinProtected = requiredPin !== ''

  // Parse optional body on POST
  let parsedBody = {}
  if (req.method === 'POST' && req.body != null) {
    if (typeof req.body === 'string') {
      try {
        parsedBody = JSON.parse(req.body)
      } catch {
        parsedBody = {}
      }
    } else if (typeof req.body === 'object') {
      parsedBody = req.body
    }
  }

  const providedPin = String(req.headers['x-turn-pin'] ?? parsedBody.pin ?? '').trim()
  const roomId = sanitizeRoomId(parsedBody.roomId)

  if (pinProtected) {
    if (configuredProvider === 'none') {
      res.status(200).json({ provider: 'none', requiresPin: true, iceServers: [] })
      return
    }
    if (providedPin === '' || !safeEqual(providedPin, requiredPin)) {
      res.status(401).json({
        provider: 'locked',
        requiresPin: true,
        iceServers: [],
        error: 'PIN de anfitrión requerido para generar credenciales TURN'
      })
      return
    }
  }

  if (configuredProvider === 'none') {
    res.status(200).json({ provider: 'none', requiresPin: false, iceServers: [] })
    return
  }

  try {
    const result =
      (await fetchCloudflareTurn(roomId)) ??
      (await fetchMeteredTurn()) ??
      getStaticTurn()

    if (result != null) {
      res.status(200).json({
        ...result,
        protected: pinProtected,
        requiresPin: false
      })
      return
    }

    res.status(200).json({ provider: 'none', requiresPin: false, iceServers: [] })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'TURN fetch failed'
    res.status(200).json({ provider: 'error', requiresPin: false, iceServers: [], error: message })
  }
}
