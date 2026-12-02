'use client'
import { useState } from 'react'
import { MapPin, Wallet, FileText, Receipt, Phone, Mail } from 'lucide-react'
import NewsletterPanel from './NewsletterPanel'
import CenterBreakdown from './CenterBreakdown'
import LoadCardsPanel from './LoadCardsPanel'
import SendVouchersPanel from './SendVouchersPanel'
import FaxRequestsPanel from './FaxRequestsPanel'
import TransactionsPanel from './TransactionsPanel'
import IvrSimulator from './IvrSimulator'
import ToolPanelBoundary from './ToolPanelBoundary'

// ─────────────────────────────────────────────────────────────────────────────
// כלי החלוקה — טאבים, באותו דפוס של מסך כרטיסי המזון (CardsTabs).
//
// 🔴 ערימת כרטיסים צבעוניים אחד מתחת לשני הייתה עמוסה, וכל פאנל תפס
// מקום גם כשלא נזקקו לו. טאבים מציגים אחד בכל רגע.
//
// ⚡ וזה גם פותר את האיטיות: תוכן הטאב מרונדר רק כשהוא נבחר, כך שאף
// קריאה לשרת אינה יוצאת עד שמישהו נכנס אליו.
// ─────────────────────────────────────────────────────────────────────────────

type TabId = 'centers' | 'load' | 'vouchers' | 'tx' | 'newsletter' | 'ivr'

const TABS: { id: TabId; label: string; icon: typeof MapPin }[] = [
  { id: 'centers', label: 'מוקדי חלוקה', icon: MapPin },
  { id: 'load', label: 'טעינת כרטיסים', icon: Wallet },
  { id: 'vouchers', label: 'שוברים', icon: FileText },
  { id: 'tx', label: 'עסקאות ואיפוס', icon: Receipt },
  { id: 'newsletter', label: 'ניוזלטר', icon: Mail },
  { id: 'ivr', label: 'בדיקת שלוחה', icon: Phone },
]

export default function HolidayToolsTabs({ distributionId, hideCenters = false, amountPerFamily }: { distributionId: string; hideCenters?: boolean; amountPerFamily?: number }) {
  // ⚠️ בחלוקה בשלבים המוקדים יושבים בלשונית "מוקדים" של המסך — לא פעמיים.
  const [tab, setTab] = useState<TabId>(hideCenters ? 'load' : 'centers')

  return (
    <div id="tools-centers" className="flex flex-col gap-5">
      {/* ⚠️ flex-wrap ולא overflow-x-auto: גלילה לרוחב אסורה במערכת
          (eslint-rules/no-horizontal-scroll). בנייד הטאבים יורדים לשורה
          שנייה במקום להיחתך מחוץ למסך. */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {TABS.filter(t => !(hideCenters && t.id === 'centers')).map(t => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 border-b-2 -mb-px px-4 py-2.5 text-sm font-medium transition-colors
                ${active ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              <Icon size={16} /> {t.label}
            </button>
          )
        })}
      </div>

      {/* ⚠️ רינדור מותנה ולא hidden: פאנל מוסתר עדיין רץ ויורה קריאות.

          🔴 כל פאנל בגבול-שגיאה משלו: עד כה תקלה באחד מהם הפילה את
          **כל** דף החלוקה, כולל טבלת הנרשמים והאישורים. אובדן הגישה
          לחלוקה כולה בגלל פאנל צדדי חמור בהרבה מהתקלה עצמה. */}
      {tab === 'centers' && !hideCenters && (
        <ToolPanelBoundary name="מוקדי חלוקה"><CenterBreakdown distributionId={distributionId} /></ToolPanelBoundary>
      )}
      {tab === 'load' && (
        <ToolPanelBoundary name="טעינת כרטיסים"><LoadCardsPanel distributionId={distributionId} amountPerFamily={amountPerFamily} /></ToolPanelBoundary>
      )}
      {tab === 'vouchers' && (
        <div className="space-y-4">
          <ToolPanelBoundary name="שוברים"><SendVouchersPanel distributionId={distributionId} /></ToolPanelBoundary>
          <ToolPanelBoundary name="בקשות פקס"><FaxRequestsPanel distributionId={distributionId} /></ToolPanelBoundary>
        </div>
      )}
      {tab === 'tx' && (
        <ToolPanelBoundary name="עסקאות ואיפוס"><TransactionsPanel distributionId={distributionId} /></ToolPanelBoundary>
      )}
      {tab === 'newsletter' && (
        <ToolPanelBoundary name="ניוזלטר"><NewsletterPanel distributionId={distributionId} /></ToolPanelBoundary>
      )}
      {tab === 'ivr' && (
        <ToolPanelBoundary name="בדיקת שלוחה"><IvrSimulator distributionId={distributionId} /></ToolPanelBoundary>
      )}
    </div>
  )
}
