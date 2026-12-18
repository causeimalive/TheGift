// Minimal browser-environment shims for node-based tests. The modules under
// test guard their window/navigator usage with typeof checks, but localStorage
// is a hard dependency of the outbox and storage layers.
class LocalStorageMock implements Storage {
  private map = new Map<string, string>()
  get length() {
    return this.map.size
  }
  clear() {
    this.map.clear()
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null
  }
  removeItem(key: string) {
    this.map.delete(key)
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value))
  }
}

export function resetLocalStorage() {
  ;(globalThis as Record<string, unknown>).localStorage = new LocalStorageMock()
}

resetLocalStorage()
