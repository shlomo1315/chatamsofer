#!/usr/bin/env bash
# הקמת Amazon SES לגיליון השבועי. מריצים ב-CloudShell (פרנקפורט). אפשר להריץ שוב בבטחה.
#   bash ses-setup.sh prepare   ← דומיין, קבוצת דיווחים, משתמש שליחה, הרשאות. מדפיס את רשומות ה-DNS.
#   bash ses-setup.sh request   ← בקשת האישור לשליחה המונית (אחרי שהדומיין אומת).
#   bash ses-setup.sh connect   ← שומר את פרטי החיבור בסוד ומפעיל את השרת מחדש. מריצים אחרי שהקוד נפרס, ולא בזמן שליחת גיליון.
# שום שלב לא שולח מיילים ולא מעביר את הגיליון לאמזון. המתג נפרד: app_settings.bulk_mail_provider.
set -euo pipefail
export AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
DOMAIN=chasamsofer.info; SITE=https://chasamsofer.co.il
SET=chasamsofer-bulk; TOPIC_NAME=chasamsofer-ses-events; SMTP_USER=chasamsofer-ses-smtp; CLI_USER=chatamsofer-cli
SECRET=chasamsofer/prod; APP=chasamsofer
ACC=$(aws sts get-caller-identity --query Account --output text)
TOPIC="arn:aws:sns:$AWS_DEFAULT_REGION:$ACC:$TOPIC_NAME"

prepare() {
  aws sesv2 get-email-identity --email-identity "$DOMAIN" >/dev/null 2>&1 || aws sesv2 create-email-identity --email-identity "$DOMAIN" >/dev/null
  aws sesv2 put-email-identity-mail-from-attributes --email-identity "$DOMAIN" --mail-from-domain "ses.$DOMAIN" --behavior-on-mx-failure USE_DEFAULT_VALUE
  aws sesv2 get-configuration-set --configuration-set-name "$SET" >/dev/null 2>&1 || aws sesv2 create-configuration-set --configuration-set-name "$SET"
  aws sns create-topic --name "$TOPIC_NAME" >/dev/null
  aws sns set-topic-attributes --topic-arn "$TOPIC" --attribute-name SignatureVersion --attribute-value 2
  aws sns set-topic-attributes --topic-arn "$TOPIC" --attribute-name Policy --attribute-value "$(jq -nc --arg t "$TOPIC" --arg a "$ACC" \
    '{Version:"2012-10-17",Statement:[{Effect:"Allow",Principal:{Service:"ses.amazonaws.com"},Action:"sns:Publish",Resource:$t,Condition:{StringEquals:{"AWS:SourceAccount":$a}}}]}')"
  DEST=$(jq -nc --arg t "$TOPIC" '{Enabled:true,MatchingEventTypes:["DELIVERY","BOUNCE","COMPLAINT","REJECT","RENDERING_FAILURE"],SnsDestination:{TopicArn:$t}}')
  VERB=create; [ "$(aws sesv2 get-configuration-set-event-destinations --configuration-set-name "$SET" --query "length(EventDestinations[?Name=='sns'])" --output text)" = 0 ] || VERB=update
  [ $VERB = update ] || sleep 10 # שהמדיניות של הנושא תתפשט
  aws sesv2 $VERB-configuration-set-event-destination --configuration-set-name "$SET" --event-destination-name sns --event-destination "$DEST"

  # משתמש שיכול רק לשלוח, ורק מכתובת הגיליון
  FROM=$(aws secretsmanager get-secret-value --secret-id "$SECRET" --query SecretString --output text | jq -r '.GILYONOT_FROM_EMAIL // ""'); FROM=${FROM:-d@$DOMAIN}
  aws iam get-user --user-name "$SMTP_USER" >/dev/null 2>&1 || aws iam create-user --user-name "$SMTP_USER" >/dev/null
  aws iam put-user-policy --user-name "$SMTP_USER" --policy-name send-only --policy-document "$(jq -nc --arg f "$FROM" \
    '{Version:"2012-10-17",Statement:[{Effect:"Allow",Action:"ses:SendRawEmail",Resource:"*",Condition:{StringEquals:{"ses:FromAddress":$f}}}]}')"
  # צפייה בלבד למשתמש הניהול: מצב החשבון, הדומיין והדיווחים. בלי הרשאת שליחה.
  aws iam put-user-policy --user-name "$CLI_USER" --policy-name chatamsofer-cli-ses-read --policy-document \
    '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["ses:Get*","ses:List*"],"Resource":"*"}]}'

  echo; echo "=== רשומות DNS להוספה בדומיין $DOMAIN (לא מוחקים שום רשומה קיימת) ==="
  for T in $(aws sesv2 get-email-identity --email-identity "$DOMAIN" --query 'DkimAttributes.Tokens[]' --output text); do
    echo "CNAME | $T._domainkey.$DOMAIN | $T.dkim.amazonses.com"
  done
  echo "MX    | ses.$DOMAIN | feedback-smtp.$AWS_DEFAULT_REGION.amazonses.com | עדיפות 10"
  echo "TXT   | ses.$DOMAIN | v=spf1 include:amazonses.com ~all"
  echo; aws sesv2 get-account --query '{Production:ProductionAccessEnabled,Quota:SendQuota,Status:EnforcementStatus}'
}

request() {
  ST=$(aws sesv2 get-email-identity --email-identity "$DOMAIN" --query DkimAttributes.Status --output text)
  [ "$ST" = SUCCESS ] || { echo "הדומיין עוד לא אומת ($ST). בודקים שרשומות ה-DNS נוספו ומנסים שוב."; exit 1; }
  read -rp "כתובת מייל שאמזון תענה אליה: " CONTACT
  DESC="We send a weekly Torah newsletter (PDF attached) to about 11,400 subscribers, plus occasional announcements to the same community; about 90,000 emails per month. Every email has one-click unsubscribe (List-Unsubscribe) and an unsubscribe link. Bounces and complaints arrive via SNS; hard bounces and complaints are removed automatically. Addresses that bounced repeatedly were removed in early December; since then the bounce rate was 0.45% (Dec 9 issue) and 0.23% (Dec 17 issue). Requested: 50,000 emails per 24 hours, 14 per second."
  echo "$DESC"; read -rp "לשלוח את הבקשה הזו לאמזון? (yes): " OK; [ "$OK" = yes ] || exit 0
  aws sesv2 put-account-details --production-access-enabled --mail-type MARKETING --website-url "$SITE" \
    --contact-language EN --additional-contact-email-addresses "$CONTACT" --use-case-description "$DESC"
  echo "הבקשה נשלחה. תשובה ראשונה מגיעה תוך 96 שעות."
}

connect() {
  CUR=$(aws secretsmanager get-secret-value --secret-id "$SECRET" --query SecretString --output text)
  if [ -z "$(jq -r '.SES_SMTP_PASS // ""' <<<"$CUR")" ]; then
    KEY=$(aws iam create-access-key --user-name "$SMTP_USER" --query AccessKey)
    # נכשל לפני שהסוד נשמר: מוחקים את המפתח, אחרת הוא נשאר יתום
    trap 'aws iam delete-access-key --user-name "$SMTP_USER" --access-key-id "$(jq -r .AccessKeyId <<<"$KEY")"' EXIT
    # סיסמת SMTP נגזרת מהמפתח לפי הנוסחה של אמזון. לא מודפסת.
    PASS=$(K=$(jq -r .SecretAccessKey <<<"$KEY") R=$AWS_DEFAULT_REGION python3 -c '
import os,hmac,hashlib,base64
s=lambda k,m:hmac.new(k,m.encode(),hashlib.sha256).digest()
k=("AWS4"+os.environ["K"]).encode()
for m in ("11111111",os.environ["R"],"ses","aws4_request","SendRawEmail"): k=s(k,m)
print(base64.b64encode(bytes([4])+k).decode())')
    CUR=$(U=$(jq -r .AccessKeyId <<<"$KEY") P="$PASS" jq '.SES_SMTP_USER=env.U | .SES_SMTP_PASS=env.P' <<<"$CUR")
  fi
  CUR=$(jq --arg t "$TOPIC" '.SES_SNS_TOPIC_ARN=$t' <<<"$CUR")
  aws secretsmanager put-secret-value --secret-id "$SECRET" --secret-string "$CUR" >/dev/null
  trap - EXIT
  ARN=$(aws secretsmanager describe-secret --secret-id "$SECRET" --query ARN --output text)
  # ההגדרה שרצה בפועל, ולא האחרונה שנרשמה (שאולי נכשלה בפריסה)
  LIVE=$(aws ecs describe-services --cluster "$APP" --services "$APP" --query 'services[0].taskDefinition' --output text)
  NEW=$(aws ecs describe-task-definition --task-definition "$LIVE" --query taskDefinition | jq --arg a "$ARN" '
    .containerDefinitions[0].secrets |= (map(select(.name | IN("SES_SMTP_USER","SES_SMTP_PASS","SES_SNS_TOPIC_ARN") | not))
      + (["SES_SMTP_USER","SES_SMTP_PASS","SES_SNS_TOPIC_ARN"] | map({name:., valueFrom:($a+":"+.+"::")})))
    | del(.taskDefinitionArn,.revision,.status,.requiresAttributes,.compatibilities,.registeredAt,.registeredBy,.deregisteredAt)')
  TD=$(aws ecs register-task-definition --cli-input-json "$NEW" --query taskDefinition.taskDefinitionArn --output text)
  aws ecs update-service --cluster "$APP" --service "$APP" --task-definition "$TD" --force-new-deployment >/dev/null
  echo "השרת עולה מחדש, ממתינים שיסיים..."
  aws ecs wait services-stable --cluster "$APP" --services "$APP"
  NOW=$(aws ecs describe-services --cluster "$APP" --services "$APP" --query 'services[0].taskDefinition' --output text)
  [ "$NOW" = "$TD" ] || { echo "השרת חזר לגרסה הקודמת ($NOW). עוצרים כאן."; exit 1; }
  aws sns subscribe --topic-arn "$TOPIC" --protocol https --notification-endpoint "$SITE/api/webhooks/ses-events" --return-subscription-arn >/dev/null
  sleep 15; aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" --query 'Subscriptions[].[Endpoint,SubscriptionArn]' --output text
  echo "אם מופיע PendingConfirmation, האתר עוד לא אישר את המנוי."
}

case "${1:-}" in prepare|request|connect) "$1";; *) echo "שימוש: bash ses-setup.sh prepare | request | connect"; exit 1;; esac
