import { guardPage } from '@/lib/pageGuard'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowRight, HeartHandshake } from 'lucide-react'
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import { aidRowToWidowRequest, WIDOW_AID_TYPES, type AidRowLite } from '@/lib/widowAidRows'
import type { Beneficiary, WidowRequest, WidowSupportPayment } from '@/types'
import FamilyFile from './FamilyFile'

async function getFamily(id: string) {
  if (!isSupabaseConfigured()) return null
  const supabase = await createClient()
  const [widowRes, requestsRes, aidRes, paymentsRes] = await Promise.all([
    supabase.from('beneficiaries').select('*').eq('id', id).single(),
    supabase.from('widow_requests').select('*').eq('beneficiary_id', id).order('created_at', { ascending: false }),
    supabase.from('financial_aid_requests').select('id, beneficiary_id, aid_type, reason, amount, requested_amount, status, created_at, updated_at').eq('beneficiary_id', id).in('aid_type', WIDOW_AID_TYPES).order('created_at', { ascending: false }),
    supabase.from('widow_support_payments').select('*').eq('beneficiary_id', id).order('paid_at', { ascending: false }),
  ])
  // לא נמצא (PGRST116) או מזהה לא תקין (22P02) → notFound; שאר השגיאות מופצות הלאה
  if (widowRes.error && widowRes.error.code !== 'PGRST116' && widowRes.error.code !== '22P02') throw widowRes.error
  // טבלאות האלמנות עשויות שלא להתקיים בסביבת פיתוח — מתעלמים רק מ"טבלה לא קיימת"
  if (requestsRes.error && requestsRes.error.code !== '42P01' && requestsRes.error.code !== '22P02') throw requestsRes.error
  if (paymentsRes.error && paymentsRes.error.code !== '42P01' && paymentsRes.error.code !== '22P02') throw paymentsRes.error
  if (aidRes.error && aidRes.error.code !== '42P01' && aidRes.error.code !== '22P02') throw aidRes.error
  if (!widowRes.data) return null
  return {
    widow: widowRes.data as Beneficiary,
    requests: [
      ...((aidRes.data as AidRowLite[] | null) ?? []).map(aidRowToWidowRequest),
      ...((requestsRes.data as WidowRequest[]) ?? []),
    ],
    payments: (paymentsRes.data as WidowSupportPayment[]) ?? [],
  }
}

export default async function FamilyFilePage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage('widows')
  const { id } = await params
  const data = await getFamily(id)
  if (!data && isSupabaseConfigured()) notFound()
  if (!data) return <div className="max-w-2xl bg-white rounded-xl border p-8 text-center text-slate-400">הגדר Supabase לצפייה</div>

  const { widow, requests, payments } = data
  const name = [widow.family_name, widow.full_name].filter(Boolean).join(' ')

  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <div className="flex items-center gap-3">
        <Link href="/admin/widows" className="text-slate-400 hover:text-slate-600"><ArrowRight size={20} /></Link>
        <div className="w-10 h-10 bg-gold-soft rounded-xl flex items-center justify-center">
          <HeartHandshake size={18} className="text-navy" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">תיק משפחת {name}</h1>
          <p className="text-sm text-slate-500 ltr-num">{widow.id_number}</p>
        </div>
      </div>

      <FamilyFile widow={widow} requests={requests} payments={payments} />
    </div>
  )
}
