const cache = new Map<string, Promise<unknown>>()

export function loadGeoJsonOnce<T>(url: string): Promise<T> {
  let pending = cache.get(url)
  if (!pending) {
    pending = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`GeoJSON fetch failed: ${res.status}`)
        return res.json() as Promise<unknown>
      })
      .catch((err) => {
        cache.delete(url)
        throw err
      })
    cache.set(url, pending)
  }
  return pending as Promise<T>
}
