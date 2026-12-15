import { aidMoney } from '@/lib/aidCurrency'
import { guardPage } from '@/lib/pageGuard'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowRight, HandCoins } from 'lucide-react'
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import type { FinancialAidRequest, Beneficiary } from '@/types'
import { docViewUrl } from '@/lib/docUrl'
import DocThumb from '@/components/ui/DocThumb'
import DownloadDocButton from '@/components/ui/DownloadDocButton'
import Card from '@/components/ui/Card'
import FinancialAidDetail from './FinancialAidDetail'
import { FINANCIAL_AID_STATUS_LABELS } from '@/types'
import { registrationSourceLabel } from '@/lib/distributionSources'
import AidThreads from './AidThreads'
import { AID_TYPE_LABELS, AID_TYPE_PILL, AID_AFFILIATION_LABELS, aidAffiliation } from '@/components/admin/AidTypeLabels'
import { pastAidOf } from '@/lib/aidDepartmentV2'

async function getReq(id: string): Promise<FinancialAidRequest | null> {
  if (!isSupabaseConfigured()) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('financial_aid_requests')
    .select('*, beneficiary:beneficiaries(*)')
    .eq('id', id).single()
  // לא נמצא (PGRST116) או מזהה לא תקין (22P02) → notFound; שאר השגיאות מופצות הלאה
  if (error && error.code !== 'PGRST116' && error.code !== '22P02') throw error
  return data
}

type DocRow = { kind: string; file_url: string; file_name: string | null; label?: string | null }
type HistRow = { id: string; created_at: string; status: keyof typeof FINANCIAL_AID_STATUS_LABELS; requested_amount: number | null; amount: number | null; amount_currency?: string | null; is_descendant: boolean | null }

// מסמכי הבקשה (טבלה חדשה; ריקה/חסרה בבקשות ישנות) והיסטוריית בקשות קודמות לפי ת.ז.
async function getExtras(req: FinancialAidRequest): Promise<{ docs: DocRow[]; history: HistRow[] }> {
  const supabase = await createClient()
  const { data: docs } = await supabase.from('financial_aid_documents').select('kind, file_url, file_name, label').eq('request_id', req.id).order('created_at')
  const b = req.beneficiary as Beneficiary | undefined
  const idNum = b?.id_number || req.applicant_id_number
  let history: HistRow[] = []
  if (idNum || req.beneficiary_id) {
    const ors = [req.beneficiary_id ? `beneficiary_id.eq.${req.beneficiary_id}` : '', idNum ? `applicant_id_number.eq.${idNum}` : ''].filter(Boolean).join(',')
    const { data } = await supabase.from('financial_aid_requests')
      .select('id, created_at, status, requested_amount, amount, amount_currency, is_descendant')
      .or(ors).neq('id', req.id).order('created_at', { ascending: false })
    history = (data ?? []) as HistRow[]
  }
  return { docs: (docs ?? []) as DocRow[], history }
}

const fmtDate = (d?: string) => d ? new Date(d).toLocaleDateString('he-IL') : '—'

export default async function FinancialAidDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage('financial_aid')
  const { id } = await params
  const req = await getReq(id)
  if (!req && isSupabaseConfigured()) notFound()
  if (!req) return <div className="max-w-2xl bg-white rounded-xl border p-8 text-center text-slate-400">הגדר Supabase לצפייה</div>

  const b = req.beneficiary as Beneficiary | undefined
  const name = b ? ([b.family_name, b.full_name].filter(Boolean).join(' ') || b.full_name) : (req.applicant_name || '—')
  const idNumber = b?.id_number ?? req.applicant_id_number
  const affiliation = aidAffiliation(req)
  const { docs, history } = await getExtras(req)
  const money = (n?: number | null) => n != null ? `₪${Number(n).toLocaleString('he-IL')}` : '—'

  return (
    <div className="grid max-w-6xl grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex items-center gap-3">
        <Link href="/admin/financial-aid" className="text-slate-400 hover:text-slate-600"><ArrowRight size={20} /></Link>
        <div className="flex items-center gap-2">
          <HandCoins size={18} className="text-emerald-600" />
          <div>
            <h1 className="text-xl font-bold text-slate-900">{name}{!req.beneficiary_id && <span className="mr-2 rounded-full bg-slate-200 px-2 py-0.5 align-middle text-xs font-semibold text-slate-700">לא רשום באיגוד</span>}{req.is_descendant === false && <span className="mr-2 rounded-full bg-orange-100 px-2 py-0.5 align-middle text-xs font-semibold text-orange-700">לא צאצא</span>}</h1>
            <p className="text-sm text-slate-500 ltr-num">{idNumber}</p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${AID_TYPE_PILL[req.aid_type ?? 'medical']}`}>{AID_TYPE_LABELS[req.aid_type ?? 'medical']}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${affiliation === 'registered' ? 'border border-teal-200 bg-teal-50 text-teal-700' : 'border border-slate-300 bg-slate-100 text-slate-600'}`}>{AID_AFFILIATION_LABELS[affiliation]}</span>
      </div>
      {affiliation !== 'registered' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>המבקש לא רשום באיגוד הצאצאים.</b> הבקשה התקבלה כפנייה חיצונית. אפשר לאשר כרגיל, או לשלוח לו קישור הרשמה לאיגוד מתוך ההתכתבות.
        </div>
      )}

      {/* 🔴 13.12.2026: שני שרשורי מייל — הגורם המאשר ומגיש הבקשה (המוקאפ שאושר, כיוון א) */}
      <AidThreads
        requestId={req.id}
        requestNo={(req as { request_no?: number | null }).request_no ?? null}
        status={req.status}
        amount={req.amount ?? null}
        currency={req.amount_currency ?? null}
        requested={req.requested_amount ?? null}
        createdAt={req.created_at}
        decisionEmail={req.decision_email ?? null}
        sentAt={req.sent_to_decision_at ?? null}
        decisionReply={req.decision_reply ?? null}
        decisionRepliedAt={req.decision_replied_at ?? null}
        applicantName={name}
        applicantEmail={req.applicant_email || b?.email || null}
        docs={docs.length ? docs.map(d => ({ url: d.file_url, label: d.label || d.file_name || (d.kind === 'id_card' ? 'צילום ת.ז.' : 'מסמך') })) : (req.document_url ? [{ url: req.document_url, label: req.document_name || 'מסמך מצורף' }] : [])}
      />

      {/* החלטה ועדכון ידני */}
      <FinancialAidDetail key={`${req.status}-${req.amount ?? 0}`} req={req} />
    </div>

    {/* פרטי הבקשה — בעמודת הצד */}
    <div className="flex min-w-0 flex-col gap-5">
      {/* פרטי המבקש */}
      <Card>
        <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">פרטי המבקש</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <p><span className="text-slate-500">שם מלא: </span>{name}</p>
          <p><span className="text-slate-500">ת.ז: </span><span className="ltr-num">{idNumber ?? '—'}</span></p>
          {b?.spouse_name && <p><span className="text-slate-500">בן/בת זוג: </span>{b.spouse_name}</p>}
          {b?.marital_status && <p><span className="text-slate-500">מצב משפחתי: </span>{b.marital_status}</p>}
          {(b as { community_affiliation?: string | null })?.community_affiliation?.trim() &&
            <p><span className="text-slate-500">קהילה: </span>{(b as { community_affiliation?: string | null }).community_affiliation}</p>}
          <p><span className="text-slate-500">אופן ההרשמה: </span>{registrationSourceLabel((b as { registration_source?: string | null })?.registration_source)}</p>
          {!b && req.applicant_phone && <p><span className="text-slate-500">טלפון: </span><span className="ltr-num">{req.applicant_phone}</span></p>}
          {!b && req.applicant_email && <p><span className="text-slate-500">מייל: </span><span className="ltr-num">{req.applicant_email}</span></p>}
          {!b && (req.applicant_address || req.applicant_city) && <p className="col-span-2"><span className="text-slate-500">כתובת: </span>{[req.applicant_address, req.applicant_city].filter(Boolean).join(', ')}</p>}
          {!b && (() => {
            const d = (req as { applicant_details?: Record<string, string | number | null> | null }).applicant_details
            if (!d) return null
            const rows: [string, string | number | null | undefined][] = [['טלפון נוסף', d.phone2], ['תאריך לידה', d.birth_date], ['מין', d.gender === 'male' ? 'זכר' : d.gender === 'female' ? 'נקבה' : null], ['מצב משפחתי', d.marital_status], ['מספר ילדים', d.children_count], ['בן/בת זוג', d.spouse_name], ['ת.ז. בן/בת זוג', d.spouse_id_number]]
            return rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([l, v]) => <p key={l}><span className="text-slate-500">{l}: </span>{v}</p>)
          })()}
          {req.relation && <p><span className="text-slate-500">קשר למשפחה: </span>{req.relation}</p>}
          {(() => {
            const c = (req as { applicant_details?: { contacts?: Record<string, string> } | null }).applicant_details?.contacts
            if (!c) return null
            const rows: [string, string | undefined][] = [['הרב המליץ', [c.rabbiName, c.rabbiRole].filter(Boolean).join(', ')], ['טלפון הרב', c.rabbiPhone], ['עסקן מלווה', c.askanName], ['טלפון העסקן', c.askanPhone]]
            return rows.filter(([, v]) => v).map(([l, v]) => <p key={l}><span className="text-slate-500">{l}: </span><span className={l.startsWith('טלפון') ? 'ltr-num' : undefined}>{v}</span></p>)
          })()}
          {(() => {
            const k = (req as { applicant_details?: { bank?: { bankCode?: string; bankName?: string; branchCode?: string; branchName?: string; account?: string } } | null }).applicant_details?.bank
            if (!k?.account) return null
            return (
              <p className="col-span-2"><span className="text-slate-500">חשבון בנק: </span>
                {k.bankName} ({k.bankCode}) · סניף <span className="ltr-num">{k.branchCode}</span>{k.branchName ? ` ${k.branchName}` : ''} · חשבון <span className="ltr-num font-semibold">{k.account}</span>
              </p>
            )
          })()}
          {(() => {
            // סוג "אחר" ושתי שאלות החובה. בקשות ישנות בלי השדות האלה נפתחות כרגיל
            const d = (req as { applicant_details?: { other_text?: string; answers?: Record<string, string> } | null }).applicant_details
            const a = d?.answers
            const rows: [string, string | undefined][] = [['פירוט סוג הבקשה', d?.other_text]]
            // הסיוע שקיבל מאיתנו בעבר — בכרטיס נפרד למטה (15.12.2026)
            if (a?.medKind === 'ongoing') rows.push(['בקשה רפואית עבור', `צריכה שוטפת בתקופת המחלה · ${a.medDetails}`])
            else if (a?.medKind === 'treatment') rows.push(['בקשה רפואית עבור', `תשלום טיפול רפואי · עלות ${a.treatCost} · משולם ע"י קופ"ח/ביטוח/קרנות/אחר: ${a.treatCovered}`])
            if (a?.widKind === 'ongoing') rows.push(['אלמנות ויתומים עבור', 'צריכה שוטפת'])
            else if (a?.widKind === 'special') {
              const sp = a.widSpecial === 'wedding'
                ? `חתונת יתומים · קרן/תוכנית ערבים: ${a.wedFund === 'yes' ? `כן · ${a.wedFundDetails}` : 'לא'} (ההזמנה בין המסמכים)`
                : `אחר: ${a.widSpecialText}`
              rows.push(['אלמנות ויתומים עבור', `עזרה במקרה מיוחד · ${sp}`])
            }
            if (a?.fund) rows.push(['הוקמה קרן למשפחה', a.fund === 'yes' ? 'כן' : 'לא'])
            if (a?.support === 'yes') rows.push(['נתמכת בקביעות (למחייתם/צדקה)', `כן · ${a.supportDetails}`])
            else if (a?.support === 'no') rows.push(['נתמכת בקביעות (למחייתם/צדקה)', 'לא'])
            return rows.filter(([, v]) => v).map(([l, v]) => <p key={l} className="col-span-2"><span className="text-slate-500">{l}: </span>{v}</p>)
          })()}
          {req.referrer && !(req as { applicant_details?: { contacts?: unknown } | null }).applicant_details?.contacts &&<p className="col-span-2"><span className="text-slate-500">רב / ממליץ: </span>{req.referrer}</p>}
          {req.requested_amount != null &&<p><span className="text-slate-500">סכום מבוקש: </span><span className="ltr-num font-semibold">{money(req.requested_amount)}</span></p>}
          {b?.phone && <p><span className="text-slate-500">טלפון: </span><span className="ltr-num">{b.phone}</span></p>}
          {(b?.address || b?.city) && <p className="col-span-2"><span className="text-slate-500">כתובת: </span>{[b.address, b.city].filter(Boolean).join(', ')}</p>}
          <p><span className="text-slate-500">מספר ילדים: </span>{b?.children_count ?? 0}</p>
          <p><span className="text-slate-500">תאריך הבקשה: </span><span className="ltr-num">{fmtDate(req.created_at)}</span></p>
        </div>
      </Card>

      {/* 🔴 15.12.2026 (שלמה): הסיוע שהמבקש כתב בטופס שקיבל מאיתנו — מסודר ובולט */}
      {(() => {
        const past = pastAidOf((req as { applicant_details?: unknown }).applicant_details)
        if (!past) return null
        const row = (l: string, v: React.ReactNode) => <p key={l}><span className="text-slate-500">{l}: </span>{v}</p>
        return (
          <Card>
            <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">סיוע שקיבל מאיתנו בעבר (לפי הטופס)</h2>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {row('נעזר בעבר בהיכל', <b className={past.helped ? 'text-red-700' : ''}>{past.helped === true ? 'כן' : past.helped === false ? 'לא' : '—'}</b>)}
              {past.helped && row('סכום', <b className="ltr-num">{past.amount || '—'}</b>)}
              {past.helped && row('תאריך', past.date || '—')}
              {past.helped && <p className="col-span-2"><span className="text-slate-500">סיבת התמיכה: </span>{past.reason || '—'}</p>}
              <p className="col-span-2"><span className="text-slate-500">סיוע נוסף דרכינו: </span>{past.extra === true ? `כן · ${past.extraDetails}` : past.extra === false ? 'לא' : '—'}</p>
            </div>
          </Card>
        )
      })()}

      {/* נימוק + מסמך */}
      <Card>
        <h2 className="text-xs font-semibold text-slate-500 uppercase mb-2">סיבת הבקשה</h2>
        <p className="text-sm text-slate-700 whitespace-pre-wrap">{req.reason ?? '—'}</p>
        {docs.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-3">
            {docs.map((d, i) => {
              const label = d.label || (d.kind === 'id_card' ? 'צילום ת.ז.' : (d.file_name || 'מסמך'))
              return (
                <div key={d.file_url} className="flex w-28 flex-col gap-1">
                  <DocThumb href={docViewUrl(d.file_url)} rawUrl={d.file_url} name={label} size={112}
                    gallery={docs.map(x => ({ url: x.file_url, name: x.label || x.file_name || 'מסמך' }))} index={i} />
                  <span className="text-[11px] leading-snug text-slate-700" title={label}>{label}</span>
                  <DownloadDocButton url={d.file_url} docType={label} person={name} name={d.file_name || d.file_url} variant="icon" className="self-start" />
                </div>
              )
            })}
          </div>
        )}
        {docs.length === 0 && req.document_url && (
          <div className="mt-3 flex flex-col gap-1 w-28">
            <DocThumb href={docViewUrl(req.document_url)} rawUrl={req.document_url} name={req.document_name || 'מסמך מצורף'} size={112} />
            <span className="text-[11px] text-slate-600 truncate" title={req.document_name || ''}>{req.document_name || 'מסמך מצורף'}</span>
            <DownloadDocButton url={req.document_url} docType="מסמך בקשת סיוע" person={name} name={req.document_name || req.document_url} variant="icon" className="self-start" />
          </div>
        )}
      </Card>

      {/* היסטוריית בקשות קודמות של אותו מבקש (לפי ת.ז.) */}
      {history.length > 0 && (
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">בקשות קודמות ({history.length})</h2>
          <div className="min-w-0">
            <table className="w-full text-sm">
              <thead><tr className="text-right text-xs text-slate-500">
                <th className="py-1 font-medium">הוגשה</th><th className="py-1 font-medium">ביקש</th><th className="py-1 font-medium">החלטה</th><th className="py-1 font-medium">קיבל</th>
              </tr></thead>
              <tbody>
                {history.map(h => (
                  <tr key={h.id} className="border-t border-slate-100">
                    <td className="py-1.5 ltr-num">{fmtDate(h.created_at)}</td>
                    <td className="py-1.5 ltr-num">{money(h.requested_amount)}</td>
                    <td className="py-1.5"><Link href={`/admin/financial-aid/${h.id}`} className="hover:underline">{FINANCIAL_AID_STATUS_LABELS[h.status] ?? h.status}</Link>{h.is_descendant === false && <span className="mr-1 text-xs text-orange-700">(לא צאצא)</span>}</td>
                    <td className="py-1.5 ltr-num">{h.status === 'approved' && h.amount != null ? aidMoney(h.amount, h.amount_currency) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

    </div>
    </div>
  )
}
