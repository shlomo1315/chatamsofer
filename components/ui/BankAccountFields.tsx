'use client'
import { useEffect, useState } from 'react'
import ComboPick, { type ComboOption } from '@/components/ui/ComboPick'
import { ISRAEL_BANKS, bankLabel, branchLabel, type BankBranch } from '@/lib/israelBanks'
import type { AidBank, BankField } from '@/lib/aidBank'

// בנק → סניף → מספר חשבון. הסניף נפתח רק אחרי שנבחר בנק, ומתאפס כשמחליפים בנק.
// רשימת הסניפים (כ-40KB) נטענת רק כשמגיעים לשדות האלה, ולא עם הטופס.

type BranchMap = Record<string, BankBranch[]>
let cache: BranchMap | null = null
const loadBranches = () => import('@/lib/data/israelBankBranches.json').then(m => (cache = (m.default ?? m) as unknown as BranchMap))

const BANK_OPTIONS: ComboOption[] = ISRAEL_BANKS.map(b => ({ key: String(b.code), label: bankLabel(b), code: String(b.code) }))
const isBranchNo = (t: string) => /^\d{1,3}$/.test(t)

export default function BankAccountFields({ value, onChange, errors, onTouch }: {
  value: AidBank
  onChange: (v: AidBank) => void
  errors: Partial<Record<BankField, string>>
  onTouch: (f: BankField) => void
}) {
  const [branches, setBranches] = useState<BranchMap | null>(cache)
  useEffect(() => { if (!branches) loadBranches().then(setBranches).catch(() => {}) }, [branches])

  const list = branches?.[value.bankCode] ?? []
  const branchOptions: ComboOption[] = list.map(r => ({ key: String(r[0]), label: branchLabel(r), code: String(r[0]) }))
  const noList = !!value.bankCode && !!branches && !list.length

  return (
    <>
      <div className="field">
        <label className="req">בנק</label>
        <ComboPick ariaLabel="בנק" options={BANK_OPTIONS} selected={value.bankCode} invalid={!!errors.bank}
          placeholder="בחרו או הקלידו שם בנק או מספר"
          onBlur={() => onTouch('bank')}
          onPick={k => { if (k !== value.bankCode) onChange({ ...value, bankCode: k, branchCode: '', branchName: '' }) }} />
        {errors.bank && <small className="ferr" role="alert">{errors.bank}</small>}
      </div>
      <div className="field">
        <label className="req">סניף</label>
        {/* key: בנק אחר או סיום טעינת הסניפים מאפסים את השדה */}
        <ComboPick key={`${value.bankCode}:${branches ? 1 : 0}`} ariaLabel="סניף" options={branchOptions}
          selected={list.some(r => String(r[0]) === value.branchCode) ? value.branchCode : ''}
          initialText={value.branchName ? '' : value.branchCode}
          disabled={!value.bankCode} invalid={!!errors.branch}
          placeholder={!value.bankCode ? 'בחרו קודם בנק' : noList ? 'הקלידו את מספר הסניף' : 'בחרו או הקלידו שם סניף או מספר'}
          emptyText="לא נמצא סניף כזה. אפשר להקליד את מספר הסניף."
          freeText={isBranchNo}
          onBlur={() => onTouch('branch')}
          onPick={(k, free) => {
            const r = list.find(x => String(x[0]) === k)
            onChange({ ...value, branchCode: r ? k : (free ?? ''), branchName: r ? r[1] : '' })
          }} />
        {errors.branch ? <small className="ferr" role="alert">{errors.branch}</small>
          : value.branchCode && !value.branchName && <small>סניף {value.branchCode} (לא מהרשימה).</small>}
      </div>
      <div className="field">
        <label className="req">מספר חשבון</label>
        <input className="inp ltr" inputMode="numeric" autoComplete="off" maxLength={13}
          value={value.account} aria-invalid={!!errors.account || undefined}
          onChange={e => onChange({ ...value, account: e.target.value.replace(/\D/g, '').slice(0, 13) })}
          onBlur={() => onTouch('account')} />
        {errors.account && <small className="ferr" role="alert">{errors.account}</small>}
      </div>
    </>
  )
}
