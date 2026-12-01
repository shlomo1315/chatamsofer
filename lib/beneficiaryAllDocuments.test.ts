import { describe, it, expect } from 'vitest'
import { collectBeneficiaryDocuments, groupByDept } from './beneficiaryAllDocuments'

const raw = {
  documents: [
    { id: 'd1', doc_type: 'id_husband', file_url: 'https://x/documents/id.pdf', file_name: 'id.pdf', uploaded_at: '2026-03-01T10:00:00Z' },
    { id: 'd2', doc_type: 'birth_cert', file_url: 'https://x/documents/birth.jpg', file_name: 'birth.jpg', uploaded_at: '2026-03-12T09:00:00Z' },
  ],
  maternity: [{
    id: 'm1', birth_date: '2026-03-10', recovery_home: 'בית החלמה א', created_at: '2026-03-12T08:00:00Z',
    updated_at: '2026-04-01T08:00:00Z', birth_certificate_url: 'https://x/documents/birth.jpg',
    recovery_receipt_url: 'https://x/documents/receipt.pdf',
  }],
  recoveryReceipts: [{ aid_id: 'm1', home: 'בית החלמה א', url: 'https://x/documents/extra.pdf', is_initial: false, created_at: '2026-04-05T08:00:00Z' }],
  aidRequests: [{ id: 'a1', aid_type: 'medical', created_at: '2026-05-01T08:00:00Z', document_url: 'https://x/documents/med.pdf' }],
  aidDocs: [{ request_id: 'a1', kind: 'id_card', file_url: 'https://x/documents/aid-id.jpg', created_at: '2026-05-02T08:00:00Z' }],
  loans: [{ id: 'l1', amount: 5000, created_at: '2026-06-01T08:00:00Z', document_urls: [{ url: 'https://x/documents/loan.pdf', name: 'הסכם.pdf' }] }],
}

describe('collectBeneficiaryDocuments', () => {
  const docs = collectBeneficiaryDocuments(raw, t => `סוג:${t}`)

  it('מאחד מסמכים מכל המחלקות', () => {
    expect(new Set(docs.map(d => d.dept))).toEqual(new Set(['maternity', 'aid', 'loans', 'file']))
    expect(docs.find(d => d.label.startsWith('קבלת בית החלמה'))?.url).toBe('https://x/documents/receipt.pdf')
    expect(docs.find(d => d.label === 'קבלה משלימה · בית החלמה א')).toBeTruthy()
  })

  it('לא מכפיל אישור לידה שנשמר גם ב-documents וגם בהגשה, ושומר את מזהה המחיקה', () => {
    const births = docs.filter(d => d.url.endsWith('birth.jpg'))
    expect(births).toHaveLength(1)
    expect(births[0].submission).toContain('בית החלמה')
    expect(births[0].documentId).toBe('d2')
  })

  it('מסמכי תיק מסומנים כתיק ויש להם מזהה מחיקה', () => {
    const id = docs.find(d => d.url.endsWith('id.pdf'))
    expect(id?.dept).toBe('file')
    expect(id?.documentId).toBe('d1')
  })

  it('מסמכי הגשה אינם ניתנים למחיקה ותאריכם מסומן כתאריך הגשה', () => {
    const receipt = docs.find(d => d.url.endsWith('receipt.pdf'))
    expect(receipt?.documentId).toBeUndefined()
    expect(receipt?.dateApprox).toBe(true)
  })

  it('צאצא בלי מסמכים מחזיר רשימה ריקה', () => {
    expect(collectBeneficiaryDocuments({})).toEqual([])
  })
})

describe('groupByDept', () => {
  it('מסדר מחלקות לפי הסדר הקבוע וההגשה החדשה ראשונה', () => {
    const groups = groupByDept(collectBeneficiaryDocuments(raw))
    expect(groups.map(g => g.dept)).toEqual(['maternity', 'aid', 'loans', 'file'])
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(collectBeneficiaryDocuments(raw).length)
    const mat = groups[0]
    expect(mat.submissions[0].docs[0].uploadedAt! >= mat.submissions[0].docs.at(-1)!.uploadedAt!).toBe(true)
  })
})
