/**
 * Vercel Serverless Function: GET /api/turn
 *
 * Generates short-lived WebRTC TURN credentials server-side so secret API tokens
 * never touch the browser. Supports:
 *  1. Cloudflare Realtime TURN (1,000 GB/month free tier):
 *       CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
 *  2. Metered TURN (free tier without credit card):
 *       METERED_CREDENTIALS_URL  (or METERED_DOMAIN / METERED_APP_NAME + METERED_API_KEY)
 *  3. Generic static TURN credentials:
 *       TURN_URLS (+ TURN_USERNAME + TURN_CREDENTIAL)
 */

const normalizeIceServers = (raw) => {
  if (raw == null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list.filter((entry) => {
    if (entry == null || typeof entry !== 'object') return false
    const urls = entry.urls
    return (typeof urls === 'string' && urls.trim() !== '') || (Array.isArray(urls) && urls.length > 0)
  })
}

const fetchCloudflareTurn = async () => {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim()
  const apiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim()
  if (!keyId || !apiToken) return null

  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ttl: 86400 })
    }
  )

  if (!response.ok) {
    throw new Error(`Cloudflare TURN error (${response.status})`)
  }

  const data = await response.json()
  const iceServers = normalizeIceServers(data?.iceServers)
  if (iceServers.length === 0) return null
  return { provider: 'cloudflare', iceServers }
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

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const result =
      (await fetchCloudflareTurn()) ??
      (await fetchMeteredTurn()) ??
      getStaticTurn()

    if (result != null) {
      res.status(200).json(result)
      return
    }

    res.status(200).json({ provider: 'none', iceServers: [] })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'TURN fetch failed'
    res.status(200).json({ provider: 'error', iceServers: [], error: message })
  }
}
