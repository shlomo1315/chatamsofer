# מעבר לשרת אחד (EC2 t3a.medium) מאחורי CloudFront

התבנית: `aws/single-server.yml`. הגדרות המשימה: `aws/single-server-taskdefs.sh`.
**שום שלב כאן לא רץ בלי אישור של שלמה. שלב 3 דורש אישור נפרד ופסק של ברוך על ה-WAF.**

## שלבים 0 עד 2: בלי השפעה על האתר החי
1. `bash aws/single-server-taskdefs.sh` רושם שתי משפחות חדשות לפי הגרסה שרצה (329 היום), עם תזמונים כבויים.
2. מבקשים מאמזון הגדלת Response timeout של CloudFront (מכסה L-AECE9FA7, us-east-1) אם צריך יותר מ-120 שניות.
3. יוצרים change set לתבנית (`aws cloudformation create-change-set --change-set-type CREATE`), מציגים לשלמה, ורק אחרי אישור מריצים.
   פרמטרים: VpcId, SubnetIds, DbSgId (`sg-0be883f0bf962fcd6`), NedarimProxySgId (`sg-07927328a960146dc`), שני ה-ARN, OriginVerifySecret.
4. בדיקה דרך `DistributionDomain`: דפי האתר, `/api/health`, העלאת קובץ, בקשה ארוכה, מגבלת בקשות, תשלום בדיקה.
   מגבלה: כתובות Supabase והתחברות קבועות על `chasamsofer.co.il`, ולכן התחברות מלאה נבדקת רק אחרי ההחלפה (ראו חזרה לאחור).

## שלב 3: ההחלפה (02:00 שעון ישראל, באישור נפרד)
1. תעודת ACM ב-us-east-1 ל-`chasamsofer.co.il`, ו-WebACL גלובלי לפי ברוך. מעדכנים את המחסנית עם CloudFrontCertificateArn, DomainAliases, WebAclArn.
2. Fargate ל-0 (שני השירותים), ואז `bash aws/single-server-taskdefs.sh timers-on` ועדכון שני ה-ARN במחסנית (התזמונים עוברים לשרת החדש).
3. Route 53: רשומת A/AAAA (alias) של `chasamsofer.co.il` להפצה. TTL נמוך מראש.
4. בדיקות: התחברות, תשלום, העלאה, לוג `/ecs/chasamsofer`.
5. עדכון `.github/workflows/deploy-aws.yml` לשירות `chasamsofer-ec2` (ב-PR נפרד, אחרי ההחלפה).

## חזרה לאחור (כ-5 דקות)
DNS חזרה למאזן, Fargate חזרה ל-1 (שני השירותים), והשרת החדש ל-`DesiredServices=0` (כדי שהתזמונים לא ירוצו פעמיים).

## שלב 4
אחרי 7 ימים תקינים, ובאישור שלמה: מחיקת המאזן ושירותי Fargate מ-`infrastructure.yml` (בנעילות: ProxyAmiId, DbInstanceClass=db.t4g.small, CostCapUsd=170).

## הערות
- בין CloudFront לשרת התעבורה ב-HTTP, והגישה מוגבלת לכתובות של CloudFront. הכותרת `X-Origin-Verify` נשלחת, אך האתר עוד לא בודק אותה (נדרש לפני ההחלפה, ביחד עם ברוך).
- פריסה בשרת אחד עוצרת את הגרסה הישנה לפני שהחדשה עולה (כחצי דקה).
- זיהוי כתובת הגולש (`lib/rateLimit.ts`) לא דורש שינוי: CloudFront מוסיף את הכתובת בסוף `x-forwarded-for` ובין CloudFront לאתר אין proxy נוסף.
