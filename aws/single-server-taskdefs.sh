#!/usr/bin/env bash
# רושם הגדרות משימה לשרת האחד (EC2, מצב רשת host) לפי מה שרץ היום ב-Fargate.
# לא נוגע בשירותים החיים: רק יוצר משפחות חדשות (chasamsofer-ec2, chasamsofer-supabase-ec2). רישום הגדרה לא עולה כסף.
#
# שימוש:
#   bash aws/single-server-taskdefs.sh            # תזמונים פנימיים כבויים (לבדיקות במקביל ל-Fargate)
#   bash aws/single-server-taskdefs.sh timers-on  # בליל ההחלפה, אחרי ש-Fargate ירד ל-0
#
# ⚠️ המקור הוא הגרסה שרצה בפועל (לא התבנית השמורה ב-AWS): הגרסה נלקחת מה-service החי.
# ⚠️ משימה אחת בלבד מריצה את התזמונים של instrumentation.ts. בלי timers-on הדגלים *_DISABLED=1.
set -euo pipefail

REGION=eu-central-1
MODE="${1:-timers-off}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

WEB_ARN="$(aws ecs describe-services --region "$REGION" --cluster chasamsofer --services chasamsofer --query 'services[0].taskDefinition' --output text)"
SUPA_ARN="$(aws ecs describe-services --region "$REGION" --cluster chasamsofer --services chasamsofer-supabase --query 'services[0].taskDefinition' --output text)"
echo "מקור האתר: $WEB_ARN"
echo "מקור Supabase: $SUPA_ARN"

aws ecs describe-task-definition --region "$REGION" --task-definition "$WEB_ARN" --query taskDefinition > "$TMP/web.json"
aws ecs describe-task-definition --region "$REGION" --task-definition "$SUPA_ARN" --query taskDefinition > "$TMP/supa.json"

# שדות שנוצרים על ידי ECS ואסור להעביר לרישום חדש
STRIP='del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy, .deregisteredAt, .cpu, .memory)'

TIMER_FLAGS='["BOOK_FAIR_AUTO_OPEN_DISABLED","BOOK_FAIR_CLEANUP_DISABLED","DAILY_BACKUP_DISABLED","GILYONOT_DISABLED","GMAIL_WATCH_RENEW_DISABLED","GOV_SYNC_DISABLED","LEGACY_SYNC_DISABLED","LIVE_BALANCES_DISABLED","LOANS_REPORT_DISABLED","MATERNITY_CARD_RETRY_DISABLED","NEWSLETTER_DISABLED","PHONE_VOICE_STARTUP_SYNC_DISABLED","SCHEDULED_MAIL_DISABLED","UNLOAD_EXPIRED_DISABLED","VOICE_REBUILD_DISABLED"]'

# האתר: host, כתובת Supabase מקומית, זיכרון רך, ובמצב timers-off כל דגלי הכיבוי = 1
jq --arg mode "$MODE" --argjson flags "$TIMER_FLAGS" "
  $STRIP
  | .family = \"chasamsofer-ec2\"
  | .networkMode = \"host\"
  | .requiresCompatibilities = [\"EC2\"]
  | .containerDefinitions |= map(
      .memoryReservation = 1536
      | .environment |= map(if .name == \"SUPABASE_INTERNAL_URL\" then .value = \"http://127.0.0.1:8000\" else . end)
      | .logConfiguration.options[\"awslogs-stream-prefix\"] = \"app-ec2\"
      | if \$mode == \"timers-on\" then .
        else .secrets |= map(select(.name as \$n | (\$flags | index(\$n)) | not))
             | .environment += (\$flags | map({name: ., value: \"1\"}))
        end
    )
" "$TMP/web.json" > "$TMP/web-out.json"

# Supabase: host (הרכיבים מדברים דרך 127.0.0.1), זיכרון רך לכל מיכל
jq "
  $STRIP
  | .family = \"chasamsofer-supabase-ec2\"
  | .networkMode = \"host\"
  | .requiresCompatibilities = [\"EC2\"]
  | .containerDefinitions |= map(
      .memoryReservation = (if .name == \"storage\" then 256 elif .name == \"gateway\" then 32 else 128 end)
      | .logConfiguration.options[\"awslogs-stream-prefix\"] = (.name + \"-ec2\")
    )
" "$TMP/supa.json" > "$TMP/supa-out.json"

aws ecs register-task-definition --region "$REGION" --cli-input-json "file://$TMP/web-out.json" --query 'taskDefinition.taskDefinitionArn' --output text
aws ecs register-task-definition --region "$REGION" --cli-input-json "file://$TMP/supa-out.json" --query 'taskDefinition.taskDefinitionArn' --output text
