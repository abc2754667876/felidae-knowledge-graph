export type EarthTextureQuality = '4k' | '22k'
export const earthTextureURLs: Record<EarthTextureQuality, string> = {
  '4k': 'https://felidae.oss-cn-beijing.aliyuncs.com/earth/4k_marble.jpg',
  '22k': 'https://felidae.oss-cn-beijing.aliyuncs.com/earth/22k_marble.jpg',
}
const CACHE_NAME = 'felidae-earth-textures-v1'
export interface EarthTextureImage { blob: Blob; width: number; height: number }
const pending = new Map<EarthTextureQuality, Promise<EarthTextureImage>>()

async function validate(blob: Blob): Promise<EarthTextureImage> {
  // Read dimensions without decoding a 22K image into a full-sized CPU bitmap.
  const data = new DataView(await blob.slice(0, 131072).arrayBuffer())
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) throw new Error('地球贴图格式无效。')
  for (let offset = 2; offset + 8 < data.byteLength;) {
    if (data.getUint8(offset++) !== 0xff) continue
    const marker = data.getUint8(offset++)
    if (marker === 0xff) { offset--; continue }
    if (marker === 0xd8 || marker === 0x01) continue
    const length = data.getUint16(offset)
    if (length < 2) break
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const height = data.getUint16(offset + 3), width = data.getUint16(offset + 5)
      if (!width || !height) break
      // Validate compressed bytes before persisting them, but keep only a tiny
      // decoded bitmap during startup. Full GPU textures are created on demand.
      const thumbnail = await createImageBitmap(blob, { resizeWidth: 1, resizeHeight: 1 })
      thumbnail.close()
      return { blob, width, height }
    }
    offset += length
  }
  throw new Error('地球贴图无法解码。')
}

async function read(quality: EarthTextureQuality) {
  const url = earthTextureURLs[quality]
  let cache: Cache | undefined
  try { cache = await caches.open(CACHE_NAME) } catch { /* Storage can be unavailable or full. */ }
  try {
    const cached = await cache?.match(url)
    if (cached) {
      try { return await validate(await cached.blob()) }
      catch { await cache?.delete(url).catch(() => {}) }
    }
  } catch { /* A storage failure should not prevent network loading. */ }
  const signal = AbortSignal.timeout(quality === '4k' ? 30000 : 120000)
  let response: Response
  try { response = await fetch(url, { signal, priority: 'low' }) }
  catch (cause) {
    if (signal.aborted) throw cause
    response = await fetch(`/api/v1/earth/${quality}_marble.jpg`, { signal, priority: 'low' })
  }
  if (!response.ok) throw new Error(`地球贴图加载失败（${response.status}），请重试。`)
  const image = await validate(await response.blob())
  // Cache original bytes, regardless of the device-specific GPU resolution.
  await cache?.put(url, new Response(image.blob, { headers: { 'Content-Type': 'image/jpeg' } })).catch(() => {})
  return image
}

export function loadEarthTexture(quality: EarthTextureQuality) {
  let request = pending.get(quality)
  if (!request) {
    request = read(quality).catch((cause: unknown) => { pending.delete(quality); throw cause })
    pending.set(quality, request)
  }
  return request
}

export async function invalidateEarthTexture(quality: EarthTextureQuality) {
  pending.delete(quality)
  try { await (await caches.open(CACHE_NAME)).delete(earthTextureURLs[quality]) } catch { /* Best effort. */ }
}

let preloading = false
export function preloadEarthTextures() {
  if (preloading) return
  preloading = true
  // Give the small preview first access to bandwidth. Neither download is part
  // of the startup loader's completion condition or a modal's lifetime.
  void loadEarthTexture('4k').catch(() => {}).finally(() => {
    void loadEarthTexture('22k').catch(() => {})
  })
}

export function waitForEarthTexture(quality: EarthTextureQuality, signal: AbortSignal) {
  return new Promise<EarthTextureImage>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void loadEarthTexture(quality).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
