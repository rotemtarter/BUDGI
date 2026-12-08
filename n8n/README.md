# Budgi — אוטומציות ב-n8n

שלושה מיילים אוטומטיים של Budgi (PRD 4.10), שנבנו ב-n8n ורצים ב-Docker על המחשב של בעלת המוצר. n8n נגיש מהאינטרנט דרך ngrok בכתובת קבועה. ההחלטות הטכניות: ARCHITECTURE.md, ADR-22.

## ה-Workflows

| # | Workflow | מתי רץ | מה עושה |
|---|---|---|---|
| 01 | **Budgi – Weekly AI Advisor** | כל יום ראשון ב-08:00 (שעון ישראל) | מקבל מ-Budgi את רשימת הנמענים. לכל משתמש, **AI Agent** (OpenAI) קורא לכלי `get_budget_summary`, מחשב עם Calculator, ומחזיר סיכום מובנה בעברית (נושא, פתיחה, פסקאות, עד 3 המלצות, הסתייגויות). בדיקת הפלט, ואז מייל ממותג. |
| 02 | **Budgi – Critical Alert** | Webhook — מיד כשנוצרת ב-Budgi התראה חמורה | בדיקת הסוד בכותרת ובדיקת התוכן, ואז מייל עם ההתראה וקישור למרכז ההתראות. |
| 03 | **Budgi – Data Reminder** | כל יום שני ב-09:00 | מקבל מ-Budgi את המשתמשים שיש להם קמפיין פעיל ולא הזינו נתונים לשבוע שעבר, ושולח לכל אחד תזכורת. |
| 10 | **Budgi – Send Email** | נקרא מ-01, 02 ו-03 | Sub-Workflow: בונה מייל בעיצוב Budgi ושולח דרך SMTP של Brevo (3 ניסיונות). |
| 99 | **Budgi – Error Handler** | כשאחד ה-Workflows נכשל | Catch-All: שולח לבעלת המוצר מייל עם שם ה-Workflow, הצומת שנכשל, הודעת השגיאה, קישור להרצה ושעה. |

```
n8n ──(מפתח API)──▶ Budgi /api/automations/*      נמענים + סיכום של משתמש
Budgi ──(סוד)──▶ ngrok ▶ n8n Webhook                התראה חמורה
n8n ──SMTP──▶ Brevo ──▶ המשתמש
כל Workflow שנכשל ──▶ 99 Error Handler ──▶ מייל לבעלת המוצר
```

**פרטיות:** n8n מקבל מ-Budgi רק אימייל ושם לכל נמען, ואת המספרים של החודש (בלי שם, אימייל או מזהה). ה-AI לא מקבל שם או אימייל. ה-AI Agent לא יכול לבקש נתונים של משתמש אחר: מזהה המשתמש בכלי נלקח מהרשימה, לא מה-AI.

**טיפול בשגיאות:** כשל אצל משתמש אחד לא עוצר את האחרים. בסוף ההרצה, אם היה כשל, `Stop and Error` מכשיל אותה ו-99 שולח מייל. בכל קריאה ל-Budgi ול-Brevo יש ניסיונות חוזרים.

**ביטול:** משתמש שכיבה במסך ההגדרות את „מיילים שבועיים” לא מקבל את 01 ו-03. מייל 02 נשלח כל עוד התראת „חריגה מהתקציב” מופעלת.

## הפעלה (פעם אחת)

צריך: Docker Desktop פתוח, חשבון ngrok עם כתובת קבועה (Static Domain), פרטי SMTP של Brevo ומפתח OpenAI נפרד ל-n8n.

1. יצירת המפתחות המשותפים וקובץ `n8n/.env`:
   ```bash
   node scripts/setup-n8n.mjs secrets
   ```
2. מילוי השדות שהפקודה מציינת ב-`n8n/.env` (ההסבר ליד כל שדה ב-`n8n/.env.example`).
3. הפעלה, ייבוא ופרסום:
   ```bash
   node scripts/setup-n8n.mjs start
   ```
   בפעם הראשונה הסקריפט מעתיק את הנתונים (החשבון וה-Workflows הקיימים) מה-Container הישן בשם `n8n` ל-Volume חדש. ה-Container הישן לא משתנה ונשאר כבוי.

אחרי שינוי בקובצי ה-Workflows או במפתחות: `node scripts/setup-n8n.mjs import`.

## בדיקה

- בכל Workflow מתוזמן יש גם טריגר ידני **Run for the owner only**: הרצה שלו שולחת מייל רק לבעלת המוצר (`BUDGI_ADMIN_EMAIL`).
- ב-Development, `BUDGI_EMAIL_REDIRECT` מפנה כל מייל לכתובת אחת, והנמען המקורי מופיע בשורת הנושא.
- כשל מכוון לבדיקת ה-Catch-All:
  ```bash
  node scripts/setup-n8n.mjs test-error
  ```
  הפקודה שולחת ל-Webhook של 02 התראה שגויה (עם הסוד הנכון). 02 נכשל, ו-99 שולח מייל שגיאה תוך דקה. n8n מפעיל את ה-Catch-All רק בהרצה אמיתית (Webhook או תזמון) ולא בהרצה ידנית מהעורך, ולכן הבדיקה עוברת דרך ה-Webhook.

## מעבר ל-Production

1. ב-Vercel (Production): `AUTOMATIONS_API_KEY` ו-`N8N_WEBHOOK_SECRET` עם אותם ערכים כמו ב-`.env`, ו-`N8N_ALERT_WEBHOOK_URL=https://<NGROK_DOMAIN>/webhook/budgi-critical-alert`.
2. הפניית n8n ל-Production (כתובת Budgi החיה, נמענים אמיתיים, בלי הפניית מיילים) והפעלה מחדש:
   ```bash
   node scripts/setup-n8n.mjs production
   ```
   חזרה לפיתוח המקומי: `node scripts/setup-n8n.mjs development`.

## מגבלות

- המחשב, Docker ו-ngrok צריכים לפעול בשעות השליחה ובזמן הבדיקה. הרצה מתוזמנת שהוחמצה לא מושלמת.
- Brevo בחינם: 300 מיילים ביום, משותפים עם מיילי האישור ואיפוס הסיסמה.
- בחשבון ngrok חינמי, מי שפותח את הכתובת בדפדפן רואה פעם אחת דף אזהרה של ngrok.
