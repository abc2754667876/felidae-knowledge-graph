const CACHE_NAME = 'felidae-species-photos-v1'
const PHOTO_ORIGIN = 'https://felidae.oss-cn-beijing.aliyuncs.com'

async function validateImage(blob: Blob) {
  const src = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = src
    await image.decode()
  } finally {
    URL.revokeObjectURL(src)
  }
}

function createPhotoCache() {
  const controller = new AbortController()
  const pending = new Map<string, Promise<Blob>>()

  async function read(url: string): Promise<Blob> {
    const parsed = new URL(url)
    if (parsed.origin !== PHOTO_ORIGIN || !/^\/images\/\d+\/[1-9]\d*\.jpg$/.test(parsed.pathname) || parsed.search || parsed.hash) {
      throw new Error('Invalid species photo URL')
    }
    let cache: Cache | undefined
    try { cache = await caches.open(CACHE_NAME) } catch { /* Storage may be disabled. */ }
    let cached: Response | undefined
    try { cached = await cache?.match(url) } catch { /* Continue with the network. */ }
    if (cached) {
      try {
        const blob = await cached.blob()
        await validateImage(blob)
        return blob
      } catch {
        await cache?.delete(url).catch(() => {})
      }
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    let response: Response
    try {
      response = await fetch(url, { signal })
    } catch (error) {
      if (signal.aborted) throw error
      // OSS without CORS cannot provide a readable response for Cache Storage.
      response = await fetch(`/api/v1${parsed.pathname}`, { signal })
    }
    if (!response.ok) throw new Error(`Photo unavailable: ${response.status}`)
    const copy = response.clone()
    const blob = await response.blob()
    await validateImage(blob)
    await cache?.put(url, copy).catch(() => {})
    return blob
  }

  return {
    load(url: string) {
      let request = pending.get(url)
      if (!request) {
        request = read(url).finally(() => pending.delete(url))
        pending.set(url, request)
      }
      return request
    },
    dispose() { controller.abort() },
  }
}

// The graph background and inspector can request the same photo at once.
// Share in-flight work and keep it alive while either surface is mounted.
let sharedCache: ReturnType<typeof createPhotoCache> | undefined
let consumers = 0
export function createSpeciesPhotoCache() {
  const cache = sharedCache ??= createPhotoCache()
  consumers++
  let disposed = false
  return {
    load: cache.load,
    dispose() {
      if (disposed) return
      disposed = true
      if (--consumers === 0) {
        cache.dispose()
        sharedCache = undefined
      }
    },
  }
}
