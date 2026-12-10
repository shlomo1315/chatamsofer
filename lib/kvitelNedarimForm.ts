// ─────────────────────────────────────────────────────────────────────────────
// טופס הקוויטל בנדרים פלוס — פענוח לפי מיקום השדות.
//
// בטופס כל אדם הוא שלושה שדות ברצף: שם, בן/בת, שם האם (בטופס 3556: Field20-22, Field23-25 ...),
// ופרטי הבקשה של האדם ה-N יושבים ב-FieldNMax (Field1Max = האדם הראשון, Field2Max = השני).
//
// ⚠️ עד 10.12 כל ערך סווג לפי התוכן שלו, ושמות כמו "בת שבע חנה" או "בן ציון" נחשבו שורה מלאה
// ("X בן Y"), יצאו מהרצף, והבקשה התפרקה ("רחל שינדל בן —" במקום שני אנשים). כאן המיקום קובע.
// כשאין בטופס אף שדה בן/בת, אין עוגן לרצף, והקורא חוזר לסיווג לפי תוכן (kvitelNedarimPull).
//
// ⚠️ בלי תלות בשרת: הקובץ משמש גם את התצוגה במסך (KvitelRowDetails).
// ─────────────────────────────────────────────────────────────────────────────

export const RELATION_VALUE = /^(?:בן|בת|ב"ר|זכר|נקבה)$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_RE = /^\+?[\d\s-]{9,15}$/

export interface FormPerson { n: number; name: string; relation: string; mother: string; request: string }
export interface FormLayout {
  persons: FormPerson[]
  // בקשה (FieldNMax) שאין אדם במקום שלה: לא מוצמדת לאדם אחר, נשארת לבדיקה
  orphanRequests: { n: number; text: string }[]
  // שדות Field שאינם חלק מהרצף (פרטי המגיש, טלפון, מייל, טקסט חופשי)
  rest: { key: string; value: string }[]
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())
const num = (k: string) => parseInt(k.slice(5), 10)
const personLike = (v: string) => !!v && !EMAIL_RE.test(v) && !PHONE_RE.test(v) && v.length <= 60

/** הרצף של האנשים בטופס. null = אין שדה בן/בת, או שהשדות לא במרווח קבוע של 3. */
export function formLayout(row: Record<string, unknown>): FormLayout | null {
  const fields = new Map<number, string>()
  for (const [k, v] of Object.entries(row)) if (/^Field\d+$/.test(k) && str(v)) fields.set(num(k), str(v))
  const rels = [...fields].filter(([, v]) => RELATION_VALUE.test(v)).map(([n]) => n).sort((a, b) => a - b)
  if (!rels.length || rels.some(r => (r - rels[0]) % 3 !== 0)) return null
  // לפני כל בן/בת חייב לבוא שם. אחרת זה מבנה אחר (גרסה ישנה של הטופס, עם בקשה בתוך הרצף) ולא מנחשים.
  if (rels.some(r => { const v = fields.get(r - 1) ?? ''; return !personLike(v) || RELATION_VALUE.test(v) })) return null
  const base = rels[0] - 1
  const top = Math.max(...fields.keys())
  const used = new Set<number>()
  const persons: FormPerson[] = []
  for (let k = 0; base + 3 * k <= top; k++) {
    const at = (i: number) => fields.get(base + 3 * k + i) ?? ''
    const name = personLike(at(0)) ? at(0) : ''
    const relation = RELATION_VALUE.test(at(1)) ? at(1) : ''
    const mother = personLike(at(2)) && !RELATION_VALUE.test(at(2)) ? at(2) : ''
    // משבצת בלי בן/בת ובלי שם: לא אדם (למשל שדה טלפון שבמקרה נופל אחרי הרצף)
    if (!relation && !name) continue
    if (!relation && !mother) continue
    ;[name && 0, relation && 1, mother && 2].forEach(i => { if (typeof i === 'number') used.add(base + 3 * k + i) })
    persons.push({ n: k + 1, name, relation, mother, request: '' })
  }
  const orphanRequests: { n: number; text: string }[] = []
  const maxKeys = Object.keys(row).filter(k => /^Field\d+Max$/.test(k) && str(row[k])).sort((a, b) => num(a) - num(b))
  for (const k of maxKeys) {
    const n = num(k)
    const p = persons.find(x => x.n === n)
    if (p) p.request = str(row[k])
    else orphanRequests.push({ n, text: str(row[k]) })
  }
  const rest = [...fields].filter(([n]) => !used.has(n)).sort((a, b) => a[0] - b[0]).map(([n, value]) => ({ key: `Field${n}`, value }))
  return { persons, orphanRequests, rest }
}

// ── תצוגה במסך: במקום "MasofId / Field21: בן / Field20: נח" בסדר אקראי ──
const HIDDEN = /^(MasofId|ID)$/
const LABELS: Record<string, string> = { CreatedDate: 'מועד ההגשה', ClientName: 'שם המגיש', Phone: 'טלפון', Mail: 'מייל', Comments: 'הערות' }

/** שדות ההגשה מנדרים, בשפה ברורה ולפי הסדר: לכל אדם שורה אחת ("משה בן שרה") ובקשה משלו. */
export function readableNedarimFields(fields: { key: string; value: string }[]): { key: string; value: string }[] {
  const record = Object.fromEntries(fields.map(f => [f.key, f.value]))
  const layout = formLayout(record)
  if (!layout && !fields.some(f => /^Field\d+(Max)?$/.test(f.key))) return fields
  const out: { key: string; value: string }[] = []
  for (const f of fields) if (LABELS[f.key]) out.push({ key: LABELS[f.key], value: f.value })
  if (layout) {
    for (const p of layout.persons) {
      const rel = p.relation === 'בת' || p.relation === 'נקבה' ? 'בת' : p.relation ? 'בן' : 'בן/בת?'
      out.push({ key: `שם ${p.n}`, value: [p.name || '(חסר שם)', rel, p.mother || '(חסר שם האם)'].join(' ') })
      if (p.request) out.push({ key: `בקשה ${p.n}`, value: p.request })
    }
    for (const o of layout.orphanRequests) out.push({ key: `בקשה ${o.n} (בלי שם)`, value: o.text })
    for (const r of layout.rest) out.push({ key: 'שדה נוסף', value: r.value })
  } else {
    // בלי רצף מזוהה: כל השדות לפי המספר, בלי השמות הטכניים
    const sorted = fields.filter(f => /^Field\d+(Max)?$/.test(f.key))
      .sort((a, b) => (/Max$/.test(a.key) ? 1000 : 0) + num(a.key) - ((/Max$/.test(b.key) ? 1000 : 0) + num(b.key)))
    for (const f of sorted) out.push({ key: /Max$/.test(f.key) ? `בקשה ${num(f.key)}` : 'שדה', value: f.value })
  }
  const id = fields.find(f => f.key === 'ID')
  if (id) out.push({ key: 'מספר ההגשה בנדרים', value: id.value })
  for (const f of fields) if (!LABELS[f.key] && !HIDDEN.test(f.key) && !/^Field\d+(Max)?$/.test(f.key)) out.push(f)
  return out
}
