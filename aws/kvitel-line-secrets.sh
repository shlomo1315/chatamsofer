#!/usr/bin/env bash
# קו הקוויטלאך וחלוקת הש"ס — מערכת טכנוליין נפרדת. מריצים ב-CloudShell (פרנקפורט):
#   bash <(curl -fsSL "https://raw.githubusercontent.com/shlomo1315/chatamsofer/main/aws/kvitel-line-secrets.sh?$(date +%s)")
#
# 1. יוצר סוד נתיב אקראי לקו (רק אם עוד ריק) ושומר מפתח API ומספר בסוד chasamsofer/prod.
#    המפתח מוקלד מוסתר ולא מודפס. Enter ריק = משאירים את הערך הקיים.
# 2. מחבר את ארבעת המשתנים להגדרת המשימה של השרת, אם עוד לא מחוברים (הפריסה מ-GitHub מעתיקה את
#    ההגדרה החיה, כך שמשתנה שלא נוסף כאן לא יגיע לשרת לעולם).
# 3. מפעיל את השרת מחדש, ומדפיס את כתובת ה-webhook להדבקה בשלוחת ה-API בטכנוליין (סודית, לא לשתף).
set -euo pipefail
export AWS_DEFAULT_REGION=eu-central-1
SECRET="${SECRET:-chasamsofer/prod}"
CLUSTER="${CLUSTER:-chasamsofer}"
SERVICE="${SERVICE:-chasamsofer}"
FAMILY="${FAMILY:-chasamsofer}"
DOMAIN="${DOMAIN:-chasamsofer.co.il}"
KEYS="TECHNOLINE_KVITEL_SECRET TECHNOLINE_KVITEL_API_KEY TECHNOLINE_KVITEL_NUMBER TECHNOLINE_KVITEL_CALLER_ID"

CUR=$(aws secretsmanager get-secret-value --secret-id "$SECRET" --query SecretString --output text)
get() { jq -r --arg k "$1" '.[$k] // ""' <<<"$CUR"; }
put() { CUR=$(jq --arg k "$1" --arg v "$2" '.[$k]=$v' <<<"$CUR"); }
state() { [[ -n "$(get "$1")" ]] && echo "קיים" || echo "ריק"; }

# 🔴 מפתח שחסר ב-JSON מפיל את עליית השרת — לכן קודם יוצרים את כולם (ריקים)
for K in $KEYS; do jq -e --arg k "$K" 'has($k)' <<<"$CUR" >/dev/null || put "$K" ""; done
[[ -z "$(get TECHNOLINE_KVITEL_SECRET)" ]] && { put TECHNOLINE_KVITEL_SECRET "$(openssl rand -hex 24)"; echo "נוצר סוד נתיב חדש לקו."; }

read -rsp "מפתח ה-API של מערכת הקוויטלאך בטכנוליין ($(state TECHNOLINE_KVITEL_API_KEY), Enter = בלי שינוי): " V; echo
[[ -n "$V" ]] && put TECHNOLINE_KVITEL_API_KEY "$V"
read -rp "המספר הראשי של הקו ($(state TECHNOLINE_KVITEL_NUMBER), Enter = בלי שינוי): " V
[[ -n "$V" ]] && put TECHNOLINE_KVITEL_NUMBER "$V"

# שני סודות נתיב זהים חוסמים את שתי המערכות (fail-closed). לא אמור לקרות, אבל בודקים
DUP=$(jq -r '[.TECHNOLINE_MAIN_SECRET, .TECHNOLINE_YERID_SECRET, .TECHNOLINE_DISTRIBUTORS_SECRET, .TECHNOLINE_MATCHMAKERS_SECRET, .TECHNOLINE_KVITEL_SECRET] | map(select(. != null and . != "")) | (length - (unique | length))' <<<"$CUR")
[[ "$DUP" == 0 ]] || { echo "שגיאה: שתי מערכות עם אותו סוד נתיב. לא נשמר."; exit 1; }

aws secretsmanager put-secret-value --secret-id "$SECRET" --secret-string "$CUR" >/dev/null
echo "הסוד נשמר."

ARN=$(aws secretsmanager describe-secret --secret-id "$SECRET" --query ARN --output text)
TD=$(aws ecs describe-task-definition --task-definition "$FAMILY" --query taskDefinition)
MISSING=$(jq -r --arg keys "$KEYS" '($keys | split(" ")) - (.containerDefinitions[0].secrets | map(.name)) | join(" ")' <<<"$TD")
if [[ -z "$MISSING" ]]; then
  echo "המשתנים כבר מחוברים להגדרת המשימה."
  NEW_ARN=$(jq -r '.taskDefinitionArn' <<<"$TD")
else
  NEW=$(jq --arg a "$ARN" --arg m "$MISSING" '
    .containerDefinitions[0].secrets += ($m | split(" ") | map({name: ., valueFrom: ($a + ":" + . + "::")}))
    | del(.taskDefinitionArn,.revision,.status,.requiresAttributes,.compatibilities,.registeredAt,.registeredBy,.deregisteredAt)' <<<"$TD")
  NEW_ARN=$(aws ecs register-task-definition --cli-input-json "$NEW" --query taskDefinition.taskDefinitionArn --output text)
  echo "נרשמה הגדרת משימה חדשה: ${NEW_ARN##*/}"
fi

aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --task-definition "$NEW_ARN" --force-new-deployment >/dev/null
echo "השרת עולה מחדש (כ-3-5 דקות)."
echo
echo "כתובת ה-webhook לשלוחת ה-API בטכנוליין (כל שיחה נכנסת בקו החדש) — סודית, לא לשתף:"
echo "  https://$DOMAIN/api/webhooks/technoline/kvitel/$(get TECHNOLINE_KVITEL_SECRET)/menu"
