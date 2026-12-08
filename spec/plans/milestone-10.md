# Milestone 10 — אוטומציות ב-n8n: תוכנית

מקורות: PRD 4.6, 4.7, 4.10, 5.2; DESIGN 1.10, 1.18; ARCHITECTURE 5.5, 5.6, 6.2, 7.2, 7.5, 7.6, ADR-11, ADR-12, ADR-21; MILESTONES (Milestone 10); דרישות פרויקט הגמר (לפחות 3 אוטומציות ב-n8n, כל אחת ב-Workflow משלה, לפחות אחת עם AI Agent, Catch-All לשגיאות, נגישות מהאינטרנט בזמן הבדיקה).

## 1. סקירה

שלושה מיילים אוטומטיים (PRD 4.10) שרצים ב-n8n על Docker במחשב של בעלת המוצר, ונחשפים לאינטרנט דרך ngrok בכתובת קבועה. העבודה מתחלקת לשלושה חלקים:

- **חלק א — Budgi (קוד, מקומי ו-`budgi-dev`):** מתג „מיילים שבועיים”, ממשק API מאובטח ל-n8n, ושליחת התראה חמורה ל-n8n.
- **חלק ב — n8n:** חמישה Workflows, קובץ `docker-compose` ל-n8n ול-ngrok, וסקריפט הקמה. נבנה ונבדק מול `budgi-dev` ומשתמשי הבדיקה, וכל המיילים בבדיקה מופנים לכתובת של בעלת המוצר.
- **חלק ג — Production, רק אחרי אישור מפורש:** Migration על `budgi-prod`, משתני Production ב-Vercel, העברת n8n לכתובת של Production ובדיקה.

```
n8n (Docker) ──Bearer key──▶ Budgi /api/automations/*   (נמענים, סיכום של משתמש)
Budgi (אחרי שמירה) ──secret──▶ ngrok ▶ n8n Webhook        (התראה חמורה)
n8n ──SMTP──▶ Brevo ──▶ המשתמש
כל Workflow שנכשל ──▶ Catch-All ──▶ מייל לבעלת המוצר
```

## 2. החלטות

### 2.1 החלטות שהתקבלו עם בעלת המוצר
- שלוש אוטומציות: סיכום שבועי עם AI Agent, מייל על התראה חמורה, ותזכורת להזנת נתונים. הסנכרון מ-Meta, מ-Google ומ-TikTok נדחה להמשך.
- אחסון: n8n מקומי ב-Docker, עם ngrok.
- מתג „מיילים שבועיים” בהגדרות (ברירת מחדל: מופעל).
- בזמן הבדיקה של פרויקט הגמר האוטומציות עובדות מול Production. הבנייה והבדיקות נעשות קודם מול `budgi-dev`.

### 2.2 החלטות טכניות (יתועדו ב-ADR-22)
1. **מתג המיילים:** עמודה `profiles.weekly_emails_enabled boolean not null default true`, עם הרשאת עדכון לעמודה בלבד (כמו `business_name`). השמירה ב-Server Action, עם בדיקת Zod.
2. **אימות של n8n מול Budgi:** כותרת `Authorization: Bearer <AUTOMATIONS_API_KEY>`, עם השוואה בזמן קבוע (`timingSafeEqual`). המשתנה לא מוגדר → 503, כלומר הממשק כבוי. מפתח שגוי → 401, בלי פרטים. כל התשובות `Cache-Control: no-store`. הנתיב `/api/automations` נוסף לרשימת הנתיבים הציבוריים ב-`src/proxy.ts`, כי אין בו Session, והבדיקה נעשית ב-Route עצמו.
3. **סיכום של משתמש מסוים בלי Session שלו:** כל ה-Repositories וה-SQL (למשל `ensure_month_defaults`) מסתמכים על RLS ועל `auth.uid()`. כדי לא לשנות אותם ולא לעקוף את RLS, הפונקציה `runAsUser(userId, fn)`:
   1. יוצרת Session קצר למשתמש בצד השרת: `auth.admin.generateLink({ type: "magiclink" })` ואחר כך `verifyOtp({ token_hash })`. אף מייל לא נשלח.
   2. מריצה את `fn` בתוך `AsyncLocalStorage`. בזמן הזה `createSupabaseServerClient()` מחזיר לקוח עם ה-Access Token של המשתמש, כך ש-RLS ממשיך להגביל כל שאילתה למשתמש הזה.
   3. מבטלת את ה-Session בסוף (`auth.admin.signOut`), גם כשיש שגיאה.

   **החלופה,** אם זה לא יעבוד (למשל אם Supabase יחסום את זה): להעביר לכל Repository שבשימוש לקוח ומזהה משתמש, ולסנן לפי `user_id`. זה דורש יותר שינויים, ויתועד ב-ADR.
4. **מה n8n מקבל (מינימום מידע):**
   - `GET /api/automations/digest-recipients`: משתמשים שהשלימו הגדרה ראשונית, שהמתג מופעל אצלם, ושיש להם שורת ביצועים בחמשת השבועות האחרונים → `[{ userId, email, name }]`. `name` הוא שם בית העסק, ואם אין — השם מ-Google, ואם אין — `null`. לכל היותר 200 נמענים בהרצה (מגבלת Brevo: 300 מיילים ביום).
   - `GET /api/automations/reminder-recipients`: משתמשים שהמתג מופעל אצלם, שיש להם לפחות קמפיין פעיל אחד, ושאין להם אף שורה לשבוע שהסתיים בשבת האחרונה (`week_start` = יום ראשון שלפניה, לפי שעון ישראל) → `{ weekStart, recipients: [...] }`.
   - `GET /api/automations/users/{userId}/summary`: אותו `AdvisorContext` שה-Advisor מקבל (ADR-12), בלי שם, אימייל, שם עסק או מזהה משתמש. `userId` לא תקין → 400. אין משתמש → 404.
   - שני ממשקי הנמענים משתמשים בלקוח ה-Service Role עם סינון מפורש. הם מחזירים רק את השדות שלמעלה.
5. **התראה חמורה ל-n8n:** ב-`checkAlerts`, אחרי שמירת ההתראות, לכל התראה חדשה בחומרה `critical` נשלח `POST` ל-`N8N_ALERT_WEBHOOK_URL` עם הכותרת `x-budgi-webhook-secret`. השליחה נעשית בתוך `after()` של Next.js, כך שהשמירה לא מחכה לה, עם Timeout של 5 שניות ובלי ניסיון חוזר. כשל נרשם בלוג (קוד בלבד) ואינו מכשיל דבר, כמו ב-ADR-11. אם המשתנה לא מוגדר, לא נשלח כלום. ה-Payload: `{ alertId, title, description, campaignName, month, recipient: { email, name } }`. המייל נשלח רק כשהתראת „חריגה מהתקציב” מופעלת, כי רק אז נוצרת התראה חמורה (PRD 4.10).
6. **סוכן ה-AI ב-n8n:**
   - **מודל:** OpenAI Chat Model, אותו מודל חסכוני של ה-Advisor (`ADVISOR_MODEL`).
   - **כלים:**
     - `get_budget_summary`: HTTP Request Tool לממשק ה-summary. ה-`userId` נלקח מהפריט שבלולאה ולא מה-AI, כך שהסוכן לא יכול לבקש נתונים של משתמש אחר.
     - `Calculator`: לחישובי אחוזים מדויקים.
   - **הנחיות:**
     - עברית ופנייה ישירה.
     - שימוש רק בנתוני הכלי. בלי נתונים או עם מעט נתונים — לומר את זה במפורש.
     - עד 3 המלצות בלשון „מומלץ לשקול”, עם סכום או אחוז רק כשהנתונים מבססים אותם.
     - הסתייגויות ונתונים חסרים.
     - בלי הבטחות ובלי פעולות (PRD 4.7, 5.5).
   - **פלט:** Structured Output Parser: `{ subject, opening, paragraphs[], recommendations[{ title, text }], caveats[] }`.
   - **בדיקה לפני שליחה:** Code node בודק שהמבנה תקין ושיש לכל היותר 3 המלצות, ומנקה HTML מהטקסט. פלט לא תקין לא נשלח, ונספר ככשל.
7. **Sub-Workflow לשליחת מייל** (`Budgi – Send Email`):
   - **קלט:** `to`, `subject`, `preheader`, `title`, `blocks`, `cta { text, path }`, `footerReason`.
   - **תבנית:** בונה HTML לפי DESIGN 1.18, באותה מסגרת כמו `supabase/email-templates/`, עם קישור בתחתית למסך ההגדרות.
   - **שליחה:** דרך SMTP של Brevo (`smtp-relay.brevo.com:587`), עם 3 ניסיונות חוזרים.
   - **הפניה בבדיקות:** אם `BUDGI_EMAIL_REDIRECT` מוגדר, כל מייל נשלח לכתובת הזו (עם הנמען המקורי בשורת הנושא). כך הבדיקות מול `budgi-dev` לא שולחות למשתמשי הבדיקה. ב-Production המשתנה ריק.
8. **טיפול בשגיאות:**
   - בכל Workflow מוגדר `Error Workflow` = `Budgi – Error Handler`, ובכל צמתי HTTP ו-SMTP מוגדר Retry On Fail.
   - בלולאות: כשל אצל משתמש אחד לא עוצר את האחרים. הכשלים נאספים, ובסוף, אם היה כשל, צומת `Stop and Error` מכשיל את ההרצה עם סיכום (כמה נכשלו ובאיזה שלב). זה מפעיל את ה-Catch-All.
   - ה-Catch-All (`Error Trigger`) שולח מייל ישירות ב-SMTP, בלי ה-Sub-Workflow, כדי שכשל בשליחה לא ייצור לולאה. המייל נשלח ל-`BUDGI_ADMIN_EMAIL`, עם שם ה-Workflow, הצומת שנכשל, הודעת השגיאה, קישור להרצה ושעה בשעון ישראל.
9. **הרצה ידנית לבדיקה:** לשני ה-Workflows המתוזמנים יש גם `Manual Trigger` בשם „הרצה לבעלת המוצר בלבד”, שמסנן את הנמענים ל-`BUDGI_ADMIN_EMAIL`. כך אפשר להדגים בזמן הבדיקה בלי לשלוח מיילים לכל המשתמשים.
10. **n8n ב-Docker:**
    - **קובץ הפעלה:** `n8n/docker-compose.yml` מריץ את n8n ואת ngrok, עם `restart: unless-stopped`, ו-ngrok בכתובת הקבועה.
    - **הגדרות:** `GENERIC_TIMEZONE` ו-`TZ` = `Asia/Jerusalem`, `WEBHOOK_URL` ו-`N8N_EDITOR_BASE_URL` = כתובת ה-ngrok, `N8N_PROXY_HOPS=1`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` (כדי לקרוא את `BUDGI_BASE_URL`, `BUDGI_EMAIL_REDIRECT` ו-`BUDGI_ADMIN_EMAIL`).
    - **הנתונים הקיימים:** ה-Volume הקיים של n8n נשמר, כדי לא לאבד את החשבון ואת מה שכבר יש בו.
    - **מול Development:** `BUDGI_BASE_URL=http://host.docker.internal:3000`. Budgi המקומית שולחת ל-`http://localhost:5678/webhook/...`.
11. **Secrets:**
    - **הערכים:** הם נמצאים ב-`.env` (Budgi) וב-`n8n/.env`. שניהם מוחרגים מ-Git לפי ה-`.gitignore` הקיים, ויש להם קובצי `.env.example` עם שמות בלבד.
    - **Credentials ב-n8n:** הם נוצרים בסקריפט `scripts/setup-n8n.mjs`, שבעלת המוצר מריצה בלחיצה אחת. הסקריפט קורא את הערכים מקובצי ה-`.env` ומכניס אותם ל-n8n (`n8n import:credentials`) עם מזהים קבועים, ואז מייבא את ה-Workflows (`n8n import:workflow`), כך שהם מחוברים ל-Credentials בלי בחירה ידנית. אני לא קורא את קובצי ה-`.env`.
    - **בקבצים:** קובצי ה-Workflows ב-Repository מכילים רק שמות ומזהים של Credentials. `check:secrets` מורחב לשמות החדשים.

### 2.3 החלטות נוספות שאישרה בעלת המוצר
- **מפתח OpenAI ל-n8n:** מפתח נפרד ל-n8n, עם תקרה חודשית נמוכה. בעלת המוצר יוצרת אותו ומזינה אותו ב-`n8n/.env`.
- **גישה של הבודק ל-n8n:** ייווצר לבודק משתמש ב-n8n. בגרסה החינמית של n8n, משתמש שאינו הבעלים רואה רק Workflows שלו, כי שיתוף Workflows הוא פיצ'ר בתשלום. אם זה המצב, בזמן הבנייה ייבדקו חלופות (למשל לתת לבודק את פרטי הבעלים, או לשלוח לו את קובצי ה-Workflows ואת ה-README), וההחלטה תהיה של בעלת המוצר.
- **שעות השליחה:** יום ראשון ב-08:00 (סיכום) ויום שני ב-09:00 (תזכורת), לפי שעון ישראל.

## 3. קבצים

### Budgi — חדשים
| קובץ | תוכן |
|---|---|
| `supabase/migrations/<ts>_weekly_emails.sql` | עמודת `weekly_emails_enabled` והרשאת עדכון לעמודה. |
| `src/server/automations/auth.ts` | בדיקת `Authorization: Bearer` (2.2.2). |
| `src/server/automations/run-as-user.ts` | `runAsUser` (2.2.3). |
| `src/server/automations/recipients.ts` | שאילתות הנמענים (2.2.4), עם לקוח Service Role וסינון מפורש. |
| `src/server/automations/notify-n8n.ts` | שליחת התראה חמורה (2.2.5). |
| `src/app/api/automations/digest-recipients/route.ts` | `GET`. |
| `src/app/api/automations/reminder-recipients/route.ts` | `GET`. |
| `src/app/api/automations/users/[userId]/summary/route.ts` | `GET`: `runAsUser` → `loadAdvisorContext`. |
| `src/features/profile/weekly-emails-toggle.tsx` | כרטיס „מיילים” עם המתג (DESIGN 1.10, אזור 4). |
| `src/lib/validation/automations.ts` | סכמות Zod: `userId`, Payload של התראה. |
| `tests/unit/automations-*.test.ts` | אימות המפתח, חישוב השבוע לתזכורת, Payload ההתראה, וכשל שליחה שלא מכשיל. |
| `tests/integration/automations-api.test.ts` | מול `budgi-dev`: בלי מפתח → 401; סיכום של משתמש A לא מכיל נתונים של B; נמענים לפי המתג והנתונים; ה-Session הזמני מבוטל. |
| `tests/e2e/weekly-emails-toggle.spec.ts` | המתג נשמר אחרי רענון. |

### Budgi — שינויים
| קובץ | שינוי |
|---|---|
| `src/lib/supabase/server.ts` | אם יש `runAsUser` פעיל — לקוח עם ה-Access Token שלו. |
| `src/lib/supabase/admin.ts` | עדכון ההערה: שימוש גם לנמענים ול-`runAsUser` (ADR-22). |
| `src/proxy.ts` | `/api/automations` ב-`PUBLIC_PATHS`. |
| `src/server/services/alerts-check.ts` | קריאה ל-`notifyCriticalAlerts` אחרי השמירה. |
| `src/server/repositories/profile.ts`, `src/features/profile/actions.ts` | קריאה ושמירה של המתג. |
| `src/app/(app)/settings/page.tsx` | הכרטיס החדש בין „התראות” ל„מידע משפטי”. |
| `src/lib/supabase/database.types.ts` | עדכון אחרי ה-Migration. |
| `scripts/check-secrets.mjs` | `AUTOMATIONS_API_KEY`, `N8N_WEBHOOK_SECRET` כ-Server-only. |
| `.env.example` | `AUTOMATIONS_API_KEY`, `N8N_ALERT_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`. |
| `spec/ARCHITECTURE.md` | ADR-22, ותוספת קצרה ל-5.5 ול-7.2 (n8n, המשתנים החדשים). |

### n8n — חדשים
| קובץ | תוכן |
|---|---|
| `n8n/docker-compose.yml` | n8n ו-ngrok (2.2.10). |
| `n8n/.env.example` | `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`, `BUDGI_BASE_URL`, `BUDGI_ADMIN_EMAIL`, `BUDGI_EMAIL_REDIRECT`, `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY`, `OPENAI_API_KEY`. |
| `n8n/workflows/01-weekly-advisor.json` | סיכום שבועי (סעיף 4). |
| `n8n/workflows/02-critical-alert.json` | התראה חמורה. |
| `n8n/workflows/03-data-reminder.json` | תזכורת. |
| `n8n/workflows/10-send-email.json` | Sub-Workflow לשליחת מייל. |
| `n8n/workflows/99-error-handler.json` | Catch-All. |
| `n8n/README.md` | מה כל Workflow עושה, תרשים, איך מפעילים ואיך מעבירים ל-Production. מתאים גם להצגה בפרויקט הגמר. |
| `scripts/setup-n8n.mjs` | Credentials וייבוא Workflows (2.2.11). |

## 4. ה-Workflows

| Workflow | טריגר | שלבים |
|---|---|---|
| **01 Budgi – Weekly AI Advisor** | Schedule: יום ראשון 08:00. Manual: לבעלת המוצר בלבד | נמענים ← לולאה (אחד-אחד) ← **AI Agent** (כלים: סיכום, מחשבון; Structured Output) ← בדיקת פלט ← Send Email. כשל אצל משתמש ← רשימת כשלים ← בסוף `Stop and Error` אם יש |
| **02 Budgi – Critical Alert** | Webhook `POST /webhook/budgi-critical-alert`, עם Header Auth ותשובה מיידית | בדיקת Payload (IF) ← בניית תוכן ← Send Email. Payload לא תקין ← `Stop and Error` |
| **03 Budgi – Data Reminder** | Schedule: יום שני 09:00. Manual: לבעלת המוצר בלבד | נמענים ← לולאה ← בניית תוכן ← Send Email. כשלים כמו ב-01 |
| **10 Budgi – Send Email** | Execute Workflow Trigger | הפניה בבדיקות ← תבנית HTML ← SMTP Brevo (3 ניסיונות) |
| **99 Budgi – Error Handler** | Error Trigger | עיצוב פרטי השגיאה ← SMTP ל-`BUDGI_ADMIN_EMAIL` |

הגדרות לכל Workflow: Timezone `Asia/Jerusalem`, Error Workflow = 99, שמירת הרצות שנכשלו. כל ה-Workflows פעילים (Active), חוץ מ-10 ו-99 שלא צריכים הפעלה.

## 5. סדר העבודה

1. **Budgi:** Migration על `budgi-dev` ← טיפוסים ← המתג בהגדרות ← ממשק ה-API (אימות, `runAsUser`, נמענים, סיכום) ← שליחת התראה חמורה ← בדיקות.
2. **הקמה (בהדרכה, פעולות שלך):** פתיחת Docker Desktop; חשבון ngrok וכתובת קבועה; מילוי `n8n/.env`; פקודה אחת שמייצרת את המפתחות הסודיים ומוסיפה אותם ל-`.env` ול-`n8n/.env`. לפני שמחליפים את ה-Container הקיים של n8n, אבדוק איך הוא מוגדר ואבקש את אישורך.
3. **n8n:** `docker compose up` ← `setup-n8n.mjs` ← Workflow 10 ו-99 ← 02 ← 03 ← 01.
4. **בדיקות מול `budgi-dev`** (סעיף 6), ואז הרצה לבדיקה שלך.
5. **Production, אחרי אישור מפורש:** Migration על `budgi-prod`, משתני Production ב-Vercel (פקודות בלחיצה אחת), ושינוי ב-n8n ל-`BUDGI_BASE_URL` של Production ו-`BUDGI_EMAIL_REDIRECT` ריק. אחר כך הרצה ידנית „לבעלת המוצר בלבד” של 01 ו-03, ויצירת חריגה מהתקציב בחשבון שלך לבדיקת 02. דחיפה לענף `production` רק לפי הנוהל ב-ARCHITECTURE 7.4.

## 6. בדיקות

- **אוטומטיות:** `npm test`, `npm run test:e2e`, `lint`, `typecheck`, `build`, `check:secrets`.
- **n8n מול `budgi-dev`:** כל המיילים מופנים לכתובת שלך.
  - 01 — מייל מגיע למשתמש בדיקה עם נתונים, והסיכום מתאים למספרים במסך הבית.
  - 03 — מייל רק למשתמש בלי נתונים לשבוע שעבר.
  - 02 — הזנת הוצאה שעוברת את התקציב שולחת מייל תוך פחות מדקה.
  - כיבוי המתג מוציא את המשתמש מ-01 ומ-03.
- **שגיאות:** מפתח Budgi שגוי ב-n8n גורם ל-01 להיכשל, ומגיע מייל מה-Catch-All. כש-n8n כבוי, שמירת נתונים ב-Budgi עדיין מצליחה.
- **אינטרנט:** כתובת ה-ngrok נפתחת מרשת אחרת (למשל מהטלפון בלי Wi-Fi), וה-Webhook עונה.

## 7. Definition of Done ← איך נבדק

| תנאי (MILESTONES) | בדיקה |
|---|---|
| המתג נשמר ומשפיע | E2E + Integration על הנמענים |
| ה-API מאובטח ומחזיר רק את המשתמש המבוקש | Integration (401, A מול B, בלי פרטים אישיים) |
| סיכום AI בעברית, מבוסס נתונים, מעוצב | הרצה ידנית של 01 והשוואה למסך הבית |
| התראה חמורה במייל תוך פחות מדקה, בלי להכשיל שמירה | בדיקה ידנית + Unit לכשל |
| תזכורת רק למי שלא הזין | Integration + הרצה ידנית של 03 |
| Catch-All עובד | כשל מכוון |
| נגיש מהאינטרנט, שעון ישראל | פתיחה מרשת אחרת; תזמון 08:00 בשעון ישראל |
| קבצים בלי Secrets, בדיקות עוברות | `check:secrets` וכל הבדיקות |
| Production אחרי אישור | סעיף 5, שלב 5 |

## 8. שאלות פתוחות ומגבלות

- **מגבלות של n8n מקומי:** המחשב, Docker ו-ngrok חייבים לפעול בזמן הבדיקה ובשעות השליחה. אם המחשב כבוי ביום ראשון ב-08:00, הסיכום של אותו שבוע לא יישלח. n8n לא משלים הרצות שהוחמצו.
- **Brevo:** 300 מיילים ביום בתוכנית החינמית, משותפים עם מיילי האישור ואיפוס הסיסמה.
- **עלות AI:** קריאה אחת עד שלוש למשתמש בשבוע.
- **ngrok:** בחשבון חינמי, מי שפותח את הכתובת בדפדפן רואה פעם אחת דף אזהרה של ngrok. קריאות מהשרת לא מושפעות מזה.
- **גישת הבודק ל-n8n:** ראו 2.3.
