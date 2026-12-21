import Link from 'next/link'
import { guardPage } from '@/lib/pageGuard'
import { getServiceClient } from '@/lib/apiAuth'
import PageHeader from '@/components/ui/PageHeader'
import { ensureEmailTexts, textFor } from '@/lib/emailTextsStore'
import { buildJourneyRows } from '@/lib/maternityEmailJourney'
import { getAutoReplyConfig, activeReplyContent } from '@/lib/autoReplyConfig'
import MaternityEmailsClient from './MaternityEmailsClient'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// לשונית "מיילים אוטומטיים" ביולדות — כל מייל שיוצא מהאגף, לפי שלבי התיק.
// הרשימה נבנית מהקטלוג (lib/emailCatalog.ts) דרך lib/maternityEmailJourney.ts,
// והנושאים מוצגים כפי שהם יוצאים היום (כולל עריכה במסך "הודעות מייל").
// ─────────────────────────────────────────────────────────────────────────────
export default async function MaternityEmailsPage() {
  await guardPage('maternity')
  await ensureEmailTexts()

  // נושא המענה האוטומטי נערך במסך המענה ונשמר בהגדרות התיבות.
  let autoReplySubject: string | null = null
  try {
    const db = getServiceClient()
    const settings = db ? (await getAutoReplyConfig(db)).maternity : undefined
    if (settings) autoReplySubject = activeReplyContent(settings).subject
  } catch { /* נופלים לנושא שבקטלוג */ }

  const rows = buildJourneyRows(textFor, { auto_reply_maternity: autoReplySubject })

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="מיילים אוטומטיים" subtitle="כל מייל שיוצא מאגף היולדות, לפי הסדר שבו היולדת מקבלת אותו">
        <Link
          href="/admin/settings"
          className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-3.5 py-2 text-xs font-bold text-white hover:bg-navy-soft transition-colors"
        >
          לעריכת הנוסחים ←
        </Link>
      </PageHeader>
      <MaternityEmailsClient rows={rows} />
    </div>
  )
}
