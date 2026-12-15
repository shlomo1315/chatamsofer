'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { readListParams, encodeColFilters, ADV_KEYS, type ListParams, type AdvFilters, DEFAULT_PAGE_SIZE } from './listParams'

// Hook לניהול מצב רשימה דרך ה-URL (page/size/q/status/sort), כדי ש:
//  • החיפוש/סינון/עמוד ירוצו בצד ה-DB (ה-server component קורא את ה-params),
//  • רענון/חזרה-אחורה/שיתוף-קישור ישמרו את המצב,
//  • realtime/refresh לא יאבדו את העמוד והפילטרים.
//
// החיפוש עובר עם debounce כדי לא לנווט על כל הקשה. שאר השינויים מיידיים.
// הפונקציות הטהורות (readListParams/PAGE_SIZES) יושבות ב-listParams.ts כדי
// שגם ה-server component יוכל לייבא אותן (קובץ זה הוא 'use client').

export { PAGE_SIZES, DEFAULT_PAGE_SIZE, readListParams, type ListParams } from './listParams'

export function useListParams(opts?: {
  defaultStatus?: string
  defaultSort?: string
  /** 🔴 העמודות שמותר למיין/לסנן לפיהן — fail-closed. ראו readListParams. */
  sortCols?: readonly string[]
  /**
   * 🔴 חיפוש חי: כשמועבר, ההקלדה *אינה* מנווטת. הפונקציה נקראת עם הטקסט
   * (debounce קצר) ומביאה תוצאות בעצמה, והכתובת מתעדכנת בשקט
   * (history.replaceState, בלי טעינה מהשרת) רק ב-commitSearch — ביציאה מהתיבה.
   * בלעדיו: כל עצירה בהקלדה טענה את כל הדף מחדש, ותשובה ישנה דרסה אותיות.
   */
  liveSearch?: (q: string) => void
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const current = readListParams(searchParams, opts)

  // ערך תיבת החיפוש מוחזק מקומית לתגובה מיידית; ה-URL מתעדכן עם debounce.
  const [qInput, setQInput] = useState(current.q)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current) }, [])

  // הטקסט העדכני בתיבה (trim) — מקור האמת לחיפוש. כל שינוי אחר (סטטוס,
  // עמוד, מיון) לוקח את q מכאן ולא מה-URL, שאולי עוד לא עודכן.
  const qRef = useRef(current.q)

  // מסנכרן את תיבת החיפוש אם ה-URL השתנה *חיצונית* (למשל ניווט אחורה).
  // 🔴 ערך שאנחנו עצמנו כתבנו לכתובת לעולם אינו דורס את התיבה: תשובה
  // ישנה ("שמר") שהגיעה אחרי שכבר הוקלד "שמרל" מחקה אותיות ("שמרר").
  const lastUrlQ = useRef(current.q)
  const ownQs = useRef(new Set<string>())
  useEffect(() => {
    if (current.q === lastUrlQ.current) return
    lastUrlQ.current = current.q
    if (ownQs.current.has(current.q)) return
    ownQs.current.clear()
    qRef.current = current.q
    setQInput(current.q)
  }, [current.q])

  const pushParams = useCallback((next: Partial<ListParams>, resetPage = true) => {
    const sp = new URLSearchParams(searchParams.toString())
    const apply = (key: string, val: string | number | undefined, def?: string | number) => {
      if (val === undefined || val === '' || val === def) sp.delete(key)
      else sp.set(key, String(val))
    }
    const q = 'q' in next ? (next.q ?? '') : qRef.current
    ownQs.current.add(q)
    apply('q', q, '')
    if ('status' in next) apply('status', next.status, opts?.defaultStatus ?? 'all')
    if ('sort' in next) apply('sort', next.sort, opts?.defaultSort ?? 'newest')
    if ('marital' in next) apply('marital', next.marital, 'all')
    if ('email' in next) apply('email', next.email, 'all')
    // ── מיון וסינון מהכותרת ──
    // ⚠️ col ריק מסיר גם את dir: כיוון בלי עמודה הוא פרמטר יתום ב-URL.
    if ('col' in next) {
      apply('col', next.col, '')
      if (!next.col) sp.delete('dir')
    }
    if ('dir' in next) apply('dir', next.dir, 'asc')
    if ('colFilters' in next) apply('f', encodeColFilters(next.colFilters ?? {}), '')
    if ('size' in next) apply('size', next.size, DEFAULT_PAGE_SIZE)
    if ('page' in next) apply('page', next.page, 1)
    // כל שינוי של חיפוש/סינון/מיון/גודל מאפס לעמוד 1 (אלא אם משנים page עצמו)
    if (resetPage && !('page' in next)) sp.delete('page')
    const qs = sp.toString()
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [router, pathname, searchParams, opts?.defaultStatus, opts?.defaultSort])

  /**
   * כתיבת הסינון המתקדם ל-URL.
   *
   * ⚠️ קודם מוחקים את *כל* מפתחות הסינון המתקדם ואז כותבים את מה שפעיל:
   * עדכון-במקום היה משאיר ב-URL שדה שהמשתמש ניקה, והסינון היה ממשיך לחול
   * בלי שיופיע בממשק.
   */
  const pushAdv = useCallback((adv: AdvFilters) => {
    const sp = new URLSearchParams(searchParams.toString())
    for (const k of ADV_KEYS) sp.delete(k)
    // הטקסט העדכני מהתיבה — ראו qRef
    ownQs.current.add(qRef.current)
    if (qRef.current) sp.set('q', qRef.current); else sp.delete('q')
    const put = (k: string, v: string | number | undefined) => {
      if (v === undefined || v === '' || v === null) return
      sp.set(k, String(v))
    }
    put('age_min', adv.ageMin); put('age_max', adv.ageMax)
    put('kids_min', adv.kidsMin); put('kids_max', adv.kidsMax)
    put('reg_from', adv.regFrom); put('reg_to', adv.regTo)
    put('community', adv.community?.trim())
    // ⚠️ מופרד בפסיקים — אותו פורמט שקורא readAdvFilters. רשימה ריקה
    // אינה נכתבת כלל, אחרת נשאר city= ריק בכתובת.
    put('city', adv.cities?.length ? adv.cities.join(',') : undefined)
    put('gender', adv.gender); put('lineage', adv.lineage)
    // כל שינוי סינון מאפס לעמוד 1 — אחרת נשארים בעמוד 7 של תוצאה בת עמוד אחד.
    sp.delete('page')
    const qs = sp.toString()
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [router, pathname, searchParams])

  const liveSearch = opts?.liveSearch
  const setSearch = useCallback((value: string) => {
    setQInput(value)
    const q = value.trim()
    qRef.current = q
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (liveSearch) {
      debounceRef.current = setTimeout(() => liveSearch(q), 120)
      return
    }
    debounceRef.current = setTimeout(() => pushParams({ q }), 300)
  }, [pushParams, liveSearch])

  /**
   * כתיבת החיפוש לכתובת בשקט — בלי טעינה מהשרת ובלי רשומה בהיסטוריה.
   * נקרא ביציאה מהתיבה, כדי שחזרה מכרטיס משפחה תחזיר את אותו חיפוש.
   */
  const commitSearch = useCallback(() => {
    if (!liveSearch || typeof window === 'undefined') return
    const sp = new URLSearchParams(window.location.search)
    const q = qRef.current
    if ((sp.get('q') ?? '') === q) return
    if (q) sp.set('q', q); else sp.delete('q')
    sp.delete('page')
    ownQs.current.add(q)
    const qs = sp.toString()
    window.history.replaceState(null, '', qs ? `${pathname}?${qs}` : pathname)
  }, [liveSearch, pathname])

  return {
    params: current,
    qInput,
    setSearch,
    commitSearch,
    setStatus: (status: string) => pushParams({ status }),
    setSort: (sort: string) => pushParams({ sort }),
    setMarital: (marital: string) => pushParams({ marital }),
    setEmail: (email: string) => pushParams({ email }),
    // ⚠️ מיון וסינון מאפסים לעמוד 1: אחרת המשתמש נשאר בעמוד 7 של
    // תוצאה שיש בה שני עמודים, ורואה מסך ריק.
    setColSort: (col: string, dir: 'asc' | 'desc') => pushParams({ col, dir }),
    setColFilters: (colFilters: Record<string, string[]>) => pushParams({ colFilters }),
    /**
     * עדכון הסינון המתקדם. מקבל את המצב המלא ומחליף אותו.
     *
     * ⚠️ מפתח שערכו ריק/undefined *נמחק* מה-URL ולא נשמר כפרמטר ריק —
     * אחרת הכתובת מתמלאת ב-age_min=&age_max=& ואי אפשר לקרוא אותה.
     */
    setAdv: (adv: AdvFilters) => pushAdv(adv),
    /** ניקוי כל הסינון המתקדם בבת אחת. */
    clearAdv: () => pushAdv({}),
    setSize: (size: number) => pushParams({ size }),
    setPage: (page: number) => pushParams({ page }, false),
  }
}
