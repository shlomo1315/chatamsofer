export const dynamic = 'force-dynamic'
export const metadata = { title: 'היכל החתם סופר - מערכת ניהול' }

import Sidebar from '@/components/layout/Sidebar'
import MobileTableCards from '@/components/admin/system/MobileTableCards'
import Header from '@/components/layout/Header'
import WelcomeModal from '@/components/ui/WelcomeModal'
import DeployBanner from '@/components/ui/DeployBanner'
import NameChangeAlert from '@/components/admin/NameChangeAlert'
import LoanPortalNoteAlert from '@/components/admin/LoanPortalNoteAlert'
import AidReplyAlert from '@/components/admin/AidReplyAlert'
import { roleAllows } from '@/lib/permissions'
import { ToastProvider } from '@/components/ui/Toast'
import { StaffPermissionsProvider } from '@/components/StaffPermissions'
import { isSupabaseConfigured } from '@/lib/supabase/server'
import { getStaffProfileForLayout } from '@/lib/apiAuth'
import AssistantWidget from '@/components/admin/AssistantWidget'
import { Profile } from '@/types'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  let profile: Profile | null = null

  if (isSupabaseConfigured()) {
    try {
      // ⚡ אותה שליפה שכבר בוצעה לצורך האימות — ממוזגת ב-cache() לכל בקשה.
      // קודם היו כאן getUser() + שאילתת profiles *נוספות*, זהות לאלה שה-proxy
      // כבר הריץ שורות ספורות קודם: 2 סבבי רשת סדרתיים כפולים לפני כל מסך ניהול.
      profile = await getStaffProfileForLayout()
    } catch {
      // Supabase not available
    }
  }

  return (
    <ToastProvider>
    <div className="admin-shell flex h-screen overflow-hidden bg-[#f7f3ea]">
      {/* 🔴 עדכון גרסה — באמצע פריסה או אחריה. ראו DeployBanner. */}
      <DeployBanner />
      {/* טבלאות רחבות → כרטיסים בנייד (ראו globals.css lt-cards) */}
      <MobileTableCards />
      <WelcomeModal />
      {/* בקשות תיקון שם ממתינות — קופצת בכניסה לתוכנה. */}
      <NameChangeAlert />
      {/* הערות מפורטל הביצוע על הלוואות — קופצת למזכירות ההלוואות בכניסה. */}
      <LoanPortalNoteAlert enabled={!!profile && (profile.role === 'admin'
        || roleAllows(profile.role, profile.permissions, 'loans', 'view'))} />
      {/* תשובה חדשה ממבקש סיוע — חלונית צפה בצד, עם קישור להתכתבות ולכרטסת. */}
      <AidReplyAlert enabled={!!profile && (profile.role === 'admin'
        || roleAllows(profile.role, profile.permissions, 'financial_aid', 'view'))} />
      <Sidebar
        isAdmin={profile?.role === 'admin'}
        role={profile?.role}
        permissions={profile?.permissions}
        mailOnlyFlag={profile?.mail_only}
        allowedMailboxes={profile?.allowed_mailboxes}
        department={profile?.department}
      />
      <div className="flex flex-col flex-1 overflow-hidden">
        <Header user={profile} />
        {/* relative: אלמנטים מוסתרים (sr-only) ממוקמים ביחס לאזור הגלילה, ולא מאריכים את הדף ומשאירים לבן מתחת. */}
        <main className="relative flex-1 overflow-y-auto">
          <div className="p-5 lg:p-6 pb-16 max-w-screen-2xl mx-auto">
            <StaffPermissionsProvider isAdmin={profile?.role === 'admin'} role={profile?.role} permissions={profile?.permissions}>
              {children}
            </StaffPermissionsProvider>
          </div>
        </main>
      </div>
      {/* עוזר AI — צף בכל מסכי הניהול. קריאה בלבד, ומכבד את הרשאות המשתמש. */}
      <AssistantWidget />
    </div>
    </ToastProvider>
  )
}
