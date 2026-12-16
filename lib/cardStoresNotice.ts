// 🔴 16.12 — רשימת החנויות המכבדות את הכרטיס משתנה מפעם לפעם. נוסח שלמה,
// מילה במילה. מוצג בגדול ובולט בכל מייל של שובר כרטיס: יולדות (3 המיילים
// דרך cardActivationNotice ב-emailTemplates) וחגים (lib/voucherMail), וגם
// בשובר ה-PDF של היולדות (card.stores ב-voucherTextsCatalog).
// ⚠️ קובץ עצמאי בלי imports: נטען גם במסך ההגדרות שבדפדפן.
export const CARD_STORES_NOTICE_TITLE = 'שימו לב!'
export const CARD_STORES_NOTICE_BODY = "מידי פעם ישנם שינויים ברשימת החנויות המכבדות את הכרטיס, על כן לפני יציאה לרכישה בחנות, נא וודאו שהחנות מכבדת את הכרטיס 'נדרים קארד' (לבירור רשימה עדכנית ניתן לבדוק במסופי ובאתר 'נדרים פלוס')"
export const CARD_STORES_NOTICE = `${CARD_STORES_NOTICE_TITLE} ${CARD_STORES_NOTICE_BODY}`
