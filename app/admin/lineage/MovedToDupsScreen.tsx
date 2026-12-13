'use client'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (13.12, החלטת שלמה: "מסך אחד, מיד") שש הלשוניות של הכפילויות במסך הזה —
// מיזוג מדורג, מיזוג בטוח, כפילויות בסבירות, רישום מקביל, דור אחרון כפול
// וילדים כפולים — עברו למסך אחד בעץ הדורות החדש, עם כלל כפילות אחד, "לא אותו
// אדם" שנשמר בכל מקום, וסנכרון מלא אחרי כל מיזוג (lib/lineageAfterChange).
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link'

export const DUPS_SCREEN_HREF = '/admin/lineage/new-tree?view=dups'

export default function MovedToDupsScreen() {
  return (
    <div dir="rtl" style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 14, padding: '16px 18px', margin: '12px 0' }}>
      <p style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#14213D' }}>הכפילויות והמיזוגים עברו למסך אחד</p>
      <p style={{ margin: '6px 0 12px', fontSize: 12.5, lineHeight: 1.7, color: '#475569' }}>
        כל הכפילויות בעץ מרוכזות עכשיו במקום אחד בעץ הדורות החדש, לפי כלל אחד. אחרי כל מיזוג מתעדכנים מיד
        הקובץ המאושר, סדר הדורות בכרטסות והבדיקה המעמיקה. &quot;לא אותו אדם&quot; נשמר לתמיד ולא חוזר באף מסך.
      </p>
      <Link href={DUPS_SCREEN_HREF}
        style={{ display: 'inline-block', background: '#14213D', color: '#fff', borderRadius: 10, padding: '8px 16px', fontSize: 13, fontWeight: 800, textDecoration: 'none' }}>
        למסך הכפילויות ←
      </Link>
    </div>
  )
}
