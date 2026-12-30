const ROOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromBase64Url = (str: string): Uint8Array => {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export interface RoomCredentials {
  roomId: string
  secretKey: string
}

export const generateRoomCredentials = (): RoomCredentials => {
  const roomRandom = new Uint8Array(8)
  crypto.getRandomValues(roomRandom)
  let suffix = ''
  for (let i = 0; i < roomRandom.length; i++) {
    suffix += ROOM_ALPHABET[roomRandom[i] % ROOM_ALPHABET.length]
  }

  const keyBytes = new Uint8Array(32)
  crypto.getRandomValues(keyBytes)

  return {
    roomId: `cine-${suffix}`,
    secretKey: toBase64Url(keyBytes)
  }
}

export const buildWatchUrl = (roomId: string, secretKey: string): string => {
  return `${window.location.origin}/watch/${encodeURIComponent(roomId)}#${secretKey}`
}

const importAesKey = async (secretKey: string): Promise<CryptoKey> => {
  const rawKey = fromBase64Url(secretKey)
  return await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  )
}

export const encryptSignalPayload = async (secretKey: string, data: unknown): Promise<string> => {
  const json = JSON.stringify(data)
  if (globalThis.crypto?.subtle == null || secretKey === '') {
    return json
  }

  const key = await importAesKey(secretKey)
  const iv = new Uint8Array(12)
  crypto.getRandomValues(iv)

  const encoded = new TextEncoder().encode(json)
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)

  return JSON.stringify({
    e: 1,
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(cipherBuffer))
  })
}

export const decryptSignalPayload = async <T>(secretKey: string, raw: string): Promise<T | null> => {
  try {
    const parsed = JSON.parse(raw) as { e?: number, iv?: string, ct?: string }
    if (parsed.e !== 1) {
      return parsed as T
    }

    if (globalThis.crypto?.subtle == null || secretKey === '' || parsed.iv == null || parsed.ct == null) {
      return null
    }

    const key = await importAesKey(secretKey)
    const iv = fromBase64Url(parsed.iv)
    const ct = fromBase64Url(parsed.ct)

    const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    const plainText = new TextDecoder().decode(plainBuffer)
    return JSON.parse(plainText) as T
  } catch {
    return null
  }
}
