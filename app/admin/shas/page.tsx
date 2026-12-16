import { guardPage } from '@/lib/pageGuard'
import { roleAllows } from '@/lib/permissions'
import type { UserPermissions } from '@/types'
import ShasClient from './ShasClient'

// חלוקת הש"ס — לומדים מקבלים על עצמם דפי גמרא עד כ"ה תשרי (יארצייט החתם סופר). דף אחד = לומד אחד בכל סבב.
// שלושה ערוצים כותבים לאותן טבלאות: טלפון (טכנוליין), נדרים פלוס, ומסך זה.
// הליבה: lib/shas/* · API: app/api/admin/shas/* · מיגרציה: 20261216_shas_division.sql
// ⚠️ הנתונים נטענים מה-API (כל נתיב בודק הרשאה בעצמו). כאן רק שומר הכניסה והרשאת העריכה.

export const dynamic = 'force-dynamic'
export const metadata = { title: 'חלוקת הש"ס' }

export default async function Page() {
  const staff = await guardPage('shas')
  const canEdit = staff.role === 'admin' || roleAllows(staff.role, staff.permissions as UserPermissions, 'shas', 'edit')
  return <ShasClient canEdit={canEdit} />
}
