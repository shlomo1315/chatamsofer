#!/usr/bin/env bash
# הגדרת חשבון MyFax (שליחת שוברים בפקס). מריצים ב-CloudShell (פרנקפורט):
#   bash <(curl -fsSL "https://raw.githubusercontent.com/shlomo1315/chatamsofer/main/aws/myfax-secrets.sh?$(date +%s)")
#
# 1. שומר MYFAX_EMAIL / MYFAX_PASSWORD בסוד chasamsofer/prod (הסיסמה מוקלדת מוסתרת ולא מודפסת).
# 2. מוסיף את שני המשתנים להגדרת המשימה של השרת, אם עוד לא שם (הפריסה מ-GitHub מעתיקה את ההגדרה החיה,
#    כך שמשתנה שלא נוסף כאן לא יגיע לשרת לעולם).
# 3. מפעיל את השרת מחדש עם ההגדרה החדשה.
# Enter ריק = משאירים את הערך הקיים. בלי חשבון (ערכים ריקים) הפקס ממשיך לצאת דרך טכנוליין.
set -euo pipefail
export AWS_DEFAULT_REGION=eu-central-1
SECRET="${SECRET:-chasamsofer/prod}"
CLUSTER="${CLUSTER:-chasamsofer}"
SERVICE="${SERVICE:-chasamsofer}"
FAMILY="${FAMILY:-chasamsofer}"

CUR=$(aws secretsmanager get-secret-value --secret-id "$SECRET" --query SecretString --output text)
get() { jq -r --arg k "$1" '.[$k] // ""' <<<"$CUR"; }
put() { CUR=$(jq --arg k "$1" --arg v "$2" '.[$k]=$v' <<<"$CUR"); }
state() { [[ -n "$(get "$1")" ]] && echo "קיים" || echo "ריק"; }

# 🔴 מפתח שחסר ב-JSON מפיל את עליית השרת — לכן קודם יוצרים את שניהם (ריקים)
for K in MYFAX_EMAIL MYFAX_PASSWORD; do
  jq -e --arg k "$K" 'has($k)' <<<"$CUR" >/dev/null || put "$K" ""
done

read -rp "המייל של חשבון MyFax ($(state MYFAX_EMAIL), Enter = בלי שינוי): " V; [[ -n "$V" ]] && put MYFAX_EMAIL "$V"
read -rsp "הסיסמה של חשבון MyFax ($(state MYFAX_PASSWORD), Enter = בלי שינוי): " V; echo; [[ -n "$V" ]] && put MYFAX_PASSWORD "$V"
aws secretsmanager put-secret-value --secret-id "$SECRET" --secret-string "$CUR" >/dev/null
echo "הסוד נשמר."

ARN=$(aws secretsmanager describe-secret --secret-id "$SECRET" --query ARN --output text)
TD=$(aws ecs describe-task-definition --task-definition "$FAMILY" --query taskDefinition)
if jq -e '.containerDefinitions[0].secrets | map(.name) | index("MYFAX_EMAIL")' <<<"$TD" >/dev/null; then
  echo "המשתנים כבר מחוברים להגדרת המשימה."
  NEW_ARN=$(jq -r '.taskDefinitionArn' <<<"$TD")
else
  NEW=$(jq --arg a "$ARN" '
    .containerDefinitions[0].secrets += [
      {name:"MYFAX_EMAIL", valueFrom:($a+":MYFAX_EMAIL::")},
      {name:"MYFAX_PASSWORD", valueFrom:($a+":MYFAX_PASSWORD::")}]
    | del(.taskDefinitionArn,.revision,.status,.requiresAttributes,.compatibilities,.registeredAt,.registeredBy,.deregisteredAt)' <<<"$TD")
  NEW_ARN=$(aws ecs register-task-definition --cli-input-json "$NEW" --query taskDefinition.taskDefinitionArn --output text)
  echo "נרשמה הגדרת משימה חדשה: ${NEW_ARN##*/}"
fi

aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --task-definition "$NEW_ARN" --force-new-deployment >/dev/null
echo "השרת עולה מחדש (כ-3-5 דקות). אחרי זה, במסך בקשות הפקס יופיע: 'שליחה דרך MyFax'."
