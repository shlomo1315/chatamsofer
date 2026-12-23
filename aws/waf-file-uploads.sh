#!/usr/bin/env bash
# מתקן את ה-WAF החי כך שהעלאת מסמכים (PDF, תמונה, Word) לא תיחסם בכלל xss-body.
# תוכן הקובץ נקרא כטקסט ונראה לפעמים כמו XSS: ב-30 יום נחסמו 269 העלאות מ-36 כתובות (23.12.2026),
# והמשפחה ראתה "שגיאה בהעלאת אישור הלידה" בלי שהקובץ הגיע לשרת.
# זהה לשינוי ב-infrastructure.yml. ארבעה נתיבים מדויקים בלבד (EXACTLY), אלה שנחסמו בפועל.
# שאר כללי ה-WAF נשארים פעילים גם שם, והשרת בודק סוג וגודל קובץ.
set -euo pipefail
REGION=${AWS_REGION:-eu-central-1}
read -r NAME ID < <(aws wafv2 list-web-acls --scope REGIONAL --region "$REGION" --query 'WebACLs[0].[Name,Id]' --output text)
aws wafv2 get-web-acl --scope REGIONAL --region "$REGION" --name "$NAME" --id "$ID" > /tmp/acl.json
node -e '
const j=require("/tmp/acl.json"), a=j.WebACL
const PATHS=["/api/portal/upload-docs","/api/portal/financial-aid-request","/api/medical/submit","/api/admin/beneficiaries/upload-document"]
const exact=p=>({ByteMatchStatement:{SearchString:Buffer.from(p).toString("base64"),FieldToMatch:{UriPath:{}},PositionalConstraint:"EXACTLY",TextTransformations:[{Priority:0,Type:"NONE"}]}})
const r=a.Rules.find(r=>r.Name==="xss-body")
if(!r) throw new Error("הכלל xss-body לא קיים. הרץ קודם את aws/waf-gilyonot-editor.sh")
const not=r.Statement.AndStatement.Statements.find(s=>s.NotStatement).NotStatement
const list=not.Statement.OrStatement ? not.Statement.OrStatement.Statements : [not.Statement]
const have=new Set(list.filter(s=>s.ByteMatchStatement).map(s=>Buffer.from(s.ByteMatchStatement.SearchString,"base64").toString()))
for (const p of PATHS) if(!have.has(p)) list.push(exact(p))
not.Statement={OrStatement:{Statements:list}}
const out={Name:a.Name,Scope:"REGIONAL",Id:a.Id,DefaultAction:a.DefaultAction,Rules:a.Rules,VisibilityConfig:a.VisibilityConfig,LockToken:j.LockToken}
for (const k of ["Description","CustomResponseBodies","CaptchaConfig","ChallengeConfig","TokenDomains","AssociationConfig"]) if (a[k]) out[k]=a[k]
require("fs").writeFileSync("/tmp/acl-new.json",JSON.stringify(out))'
aws wafv2 update-web-acl --region "$REGION" --cli-input-json file:///tmp/acl-new.json
echo "✅ ה-WAF עודכן. העלאות מסמכים לא ייחסמו יותר."
