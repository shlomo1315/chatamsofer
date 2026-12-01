/** כיתוב כפתור הייצוא לאקסל במסך הנרשמים בחלוקה: מציין כשהקובץ מסונן. */
export const EXPORT_LABEL = 'ייצוא לאקסל'
export const EXPORT_LABEL_FILTERED = 'ייצוא לאקסל מסונן לפי הסינון הנוכחי'

/**
 * סינון פעיל = אחד המסננים העליונים (חיפוש, אישור, גיל, ילדים, קהילה, מקור, עיר)
 * או מסנן כותרת בטבלה, שמקטין את הרשימה מול כל הרשומות.
 */
export function isExportFiltered(topFilterActive: boolean, shownCount: number, totalLoaded: number): boolean {
  return topFilterActive || shownCount < totalLoaded
}

export function exportLabel(filtered: boolean): string {
  return filtered ? EXPORT_LABEL_FILTERED : EXPORT_LABEL
}
