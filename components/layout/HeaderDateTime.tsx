'use client'
import { useState, useEffect, useMemo } from 'react'
import { HDate, Sedra, Locale, HebrewCalendar, flags, Zmanim, Location } from '@hebcal/core'
import { Clock, CalendarDays, BookOpen, Sparkles, Sunrise, Sun, Sunset, MoonStar } from 'lucide-react'

// מיקום לחישוב זמני הלכה. ניתן להחליף לעיר אחרת (למשל 'Bnei Brak') במידת הצורך.
const ZMANIM_LOCATION = Location.lookup('Jerusalem') ?? Location.lookup('Tel Aviv') ?? null
const ZMANIM_TZ = 'Asia/Jerusalem'

type ZmanIcon = typeof Sun
type Zman = { name: string; t: Date; Icon: ZmanIcon }

// רשימת זמני ההלכה היומיים — לכל זמן אייקון מתאים (זריחה / שמש / שקיעה / לילה)
function dayZmanim(date: Date): Zman[] {
  if (!ZMANIM_LOCATION) return []
  const z = new Zmanim(ZMANIM_LOCATION, date, false)
  const list: { name: string; fn: () => Date; Icon: ZmanIcon }[] = [
    { name: 'עלות השחר', fn: () => z.alotHaShachar(), Icon: Sunrise },
    { name: 'זמן טלית ותפילין', fn: () => z.misheyakir(), Icon: Sunrise },
    { name: 'הנץ החמה', fn: () => z.neitzHaChama(), Icon: Sunrise },
    { name: 'סוף זמן ק״ש (מג״א)', fn: () => z.sofZmanShmaMGA(), Icon: Sun },
    { name: 'סוף זמן ק״ש (גר״א)', fn: () => z.sofZmanShma(), Icon: Sun },
    { name: 'סוף זמן תפילה', fn: () => z.sofZmanTfilla(), Icon: Sun },
    { name: 'חצות היום', fn: () => z.chatzot(), Icon: Sun },
    { name: 'מנחה גדולה', fn: () => z.minchaGedola(), Icon: Sun },
    { name: 'מנחה קטנה', fn: () => z.minchaKetana(), Icon: Sun },
    { name: 'פלג המנחה', fn: () => z.plagHaMincha(), Icon: Sunset },
    { name: 'שקיעה', fn: () => z.shkiah(), Icon: Sunset },
    { name: 'צאת הכוכבים', fn: () => z.tzeit(), Icon: MoonStar },
  ]
  const out: Zman[] = []
  for (const item of list) {
    try {
      const t = item.fn()
      if (t instanceof Date && !isNaN(t.getTime())) out.push({ name: item.name, t, Icon: item.Icon })
    } catch { /* דילוג על זמן שלא ניתן לחשב */ }
  }
  // מיון כרונולוגי — חשוב כי שני סוגי ק״ש (מג״א/גר״א) לא בהכרח לפי סדר הקריאה
  return out.sort((a, b) => a.t.getTime() - b.t.getTime())
}

// הזמן ההלכתי הקרוב ביותר שעוד לא עבר (כולל מעבר ליום המחר אחרי צאת הכוכבים)
function nextZman(now: Date): Zman | null {
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const all = [...dayZmanim(now), ...dayZmanim(tomorrow)]
  return all.find(z => z.t.getTime() > now.getTime()) ?? null
}

// כמה זמן נשאר עד הזמן הקרוב — במילים: "בעוד שעתיים ו־30 דקות"
function remaining(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0 && m === 0) return 'בעוד פחות מדקה'
  const hourPart = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h > 2 ? `${h} שעות` : ''
  const minPart = m === 1 ? 'דקה' : m > 0 ? `${m} דקות` : ''
  const parts = [hourPart, minPart].filter(Boolean)
  return 'בעוד ' + parts.join(' ו־')
}

// חגים ומועדים יהודיים בלבד (כולל ראש חודש) — ללא ימי החג הישראליים המודרניים
function computeHolidays(d: Date): string[] {
  try {
    const evs = HebrewCalendar.getHolidaysOnDate(new HDate(d), true) ?? []
    const out: string[] = []
    for (const ev of evs) {
      if (ev.getFlags() & flags.MODERN_HOLIDAY) continue
      const desc = ev.getDesc()
      // "חג הבנות" לא מוצג — ביום הזה מוצגים חנוכה וראש חודש
      if (desc === 'Chag HaBanot') continue
      // "Chanukah: N Candles" = הנרות של הלילה הבא. ביום עצמו זה יום N-1 של חנוכה
      const m = /^Chanukah: (\d) Candles?$/.exec(desc)
      if (m) {
        const day = Number(m[1]) - 1
        out.push(day === 0 ? 'ערב חנוכה' : `חנוכה · יום ${'אבגדהוזח'[day - 1]}׳`)
        continue
      }
      if (desc === 'Chanukah: 8th Day') { out.push('חנוכה · יום ח׳'); continue }
      out.push(ev.render('he-x-NoNikud'))
    }
    return out
  } catch {
    return []
  }
}

// פרשת השבוע (לפי לוח ארץ ישראל) בעברית ללא ניקוד
function computeParsha(d: Date): string {
  try {
    const hd = new HDate(d)
    const sedra = new Sedra(hd.getFullYear(), true)
    const res = sedra.lookup(hd)
    const names = res.parsha.map((p: string) => Locale.gettext(p, 'he-x-NoNikud') || p)
    if (res.chag) return names.join(' ')
    return 'פרשת ' + names.join('־')
  } catch {
    return ''
  }
}

export default function HeaderDateTime() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // מפתחות ייצוב ל-useMemo: היום (YYYY-MM-DD) והדקה. החישובים הכבדים של @hebcal
  // (פרשה/חגים/תאריך עברי/זמני הלכה) אינם משתנים כל שנייה — רק כשהיום/הדקה מתחלפים.
  // בלי זה, השעון היה מריץ עשרות חישובים אסטרונומיים כל שנייה ותוקע את כל המערכת.
  const dayKey = now ? `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}` : ''
  const minuteKey = now ? `${dayKey}-${now.getHours()}-${now.getMinutes()}` : ''

  // תאריך לועזי/עברי/פרשה/חגים — מחושבים פעם ביום
  const dayInfo = useMemo(() => {
    if (!now) return { greg: '', hebrew: '', parsha: '', holidays: [] as string[] }
    let hebrew = ''
    try { hebrew = new HDate(now).renderGematriya(true) } catch { /* ignore */ }
    return {
      greg: now.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' }),
      hebrew,
      parsha: computeParsha(now),
      holidays: computeHolidays(now),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey])

  // הזמן ההלכתי הקרוב — מחושב פעם בדקה (די והותר לתצוגת "בעוד שעתיים ו־30 דקות")
  const nz = useMemo(() => (now ? nextZman(now) : null), [minuteKey]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!now) return null

  const { greg, hebrew, parsha, holidays } = dayInfo
  const time = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const nzTime = nz ? nz.t.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: ZMANIM_TZ }) : ''
  const nzRemaining = nz ? remaining(nz.t.getTime() - now.getTime()) : ''

  return (
    <div className="hidden md:flex items-center gap-3 text-xs">
      {nz && (
        <>
          <span className="inline-flex items-center gap-1.5 text-navy font-semibold tabular-nums">
            <nz.Icon size={13} className="text-gold" />
            <span>{nz.name}</span>
            <span className="ltr-num">{nzTime}</span>
            <span className="font-normal text-slate-500">({nzRemaining})</span>
          </span>
          <span className="h-3.5 w-px bg-slate-200" />
        </>
      )}
      <span className="inline-flex items-center gap-1 text-navy font-semibold tabular-nums">
        <Clock size={13} className="text-gold" /> {time}
      </span>
      <span className="h-3.5 w-px bg-slate-200" />
      <span className="inline-flex items-center gap-1.5 text-slate-600">
        <CalendarDays size={13} className="text-gold" />
        {hebrew && <span>{hebrew}</span>}
        <span className="text-slate-300">·</span>
        <span className="ltr-num">{greg}</span>
      </span>
      {parsha && (
        <>
          <span className="h-3.5 w-px bg-slate-200" />
          <span className="inline-flex items-center gap-1 text-[#8a6316] font-medium">
            <BookOpen size={13} className="text-gold" /> {parsha}
          </span>
        </>
      )}
      {holidays.length > 0 && (
        <>
          <span className="h-3.5 w-px bg-slate-200" />
          <span className="inline-flex items-center gap-1 text-amber-600 font-semibold">
            <Sparkles size={13} className="text-amber-500" /> {holidays.join(' · ')}
          </span>
        </>
      )}
    </div>
  )
}
