// מטמון קצר לדוח קמפיין: פתיחות וריענונים בתוך כמה שניות חולקים טעינה אחת מבסיס הנתונים,
// בקשות שמגיעות בזמן שטעינה רצה מצטרפות אליה, ואם הטעינה נכשלת מוחזר הדוח האחרון שהצליח.
interface Entry<T> { value: T; at: number }

export function createReportCache<T>(ttlMs = 20_000, staleMs = 10 * 60_000, now: () => number = Date.now) {
  const done = new Map<string, Entry<T>>()
  const running = new Map<string, Promise<{ value: T; stale: boolean }>>()

  return function get(key: string, load: () => Promise<T>): Promise<{ value: T; stale: boolean }> {
    const hit = done.get(key)
    if (hit && now() - hit.at < ttlMs) return Promise.resolve({ value: hit.value, stale: false })
    const inflight = running.get(key)
    if (inflight) return inflight

    const p = load()
      .then(value => {
        done.set(key, { value, at: now() })
        return { value, stale: false }
      })
      .catch(err => {
        if (hit && now() - hit.at < staleMs) return { value: hit.value, stale: true }
        throw err
      })
      .finally(() => { running.delete(key) })
    running.set(key, p)
    return p
  }
}
