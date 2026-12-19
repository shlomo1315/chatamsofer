'use client'
import { AlertTriangle, BookOpen, Pencil, Phone, UserPlus, X } from 'lucide-react'
import { EVENT_SOURCE_LABEL, type ShasEventKind, type ShasEventSource } from '@/lib/shas/eventText'

// רכיבים קטנים משותפים ליומן: אייקון לפי סוג האירוע ותג ערוץ.

const ICON: Record<ShasEventKind, { Icon: typeof BookOpen; cls: string }> = {
  took: { Icon: BookOpen, cls: 'bg-[#EAF0FA] text-[#25406E]' },
  registered: { Icon: UserPlus, cls: 'bg-[#E8F1EA] text-[#2F6B4F]' },
  cancelled: { Icon: X, cls: 'bg-[#FBEAEA] text-[#9B2C2C]' },
  details_changed: { Icon: Pencil, cls: 'bg-[#F3EEE2] text-[#4A4536]' },
  call: { Icon: Phone, cls: 'bg-gold-soft text-[#6E4F10]' },
  login: { Icon: Phone, cls: 'bg-gold-soft text-[#6E4F10]' },
  taken_conflict: { Icon: AlertTriangle, cls: 'bg-[#FBF0D6] text-[#8A5A00]' },
}

export function EventIcon({ kind, ring }: { kind: ShasEventKind; ring?: boolean }) {
  const { Icon, cls } = ICON[kind] ?? ICON.details_changed
  return (
    <span className={`relative z-[1] grid h-7 w-7 shrink-0 place-items-center rounded-full ${cls} ${ring ? 'border-2 border-paper' : ''}`} aria-hidden>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.4} />
    </span>
  )
}

const SRC_CLS: Record<ShasEventSource, string> = {
  phone: 'border-[#D3DEF0] bg-[#EAF0FA] text-[#25406E]',
  nedarim: 'border-[#E9D9AE] bg-gold-soft text-[#6E4F10]',
  admin: 'border-line bg-[#F3EEE2] text-[#4A4536]',
  system: 'border-line bg-[#F3EEE2] text-[#4A4536]',
}

export function SourceChip({ source, prefix = '' }: { source: string; prefix?: string }) {
  const s = (source in SRC_CLS ? source : 'system') as ShasEventSource
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold ${SRC_CLS[s]}`}>
      {prefix}{s === 'admin' && source === 'admin' && prefix ? 'אופן ידני' : EVENT_SOURCE_LABEL[s]}
    </span>
  )
}
