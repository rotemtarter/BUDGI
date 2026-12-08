// n8n setup for the Budgi automations (Milestone 10, ADR-22). One click each:
//
//   node scripts/setup-n8n.mjs secrets   Creates the shared secrets in .env and
//                                        n8n/.env (only where empty), and
//                                        creates n8n/.env from the example.
//   node scripts/setup-n8n.mjs start     Starts n8n + ngrok (docker compose),
//                                        moves the data of the old "n8n"
//                                        container on first run, then imports.
//   node scripts/setup-n8n.mjs import    Credentials + workflows only, then
//                                        publishes them and restarts n8n.
//   node scripts/setup-n8n.mjs production  Points n8n at Budgi in Production
//                                        (real recipients, no redirect), then start.
//   node scripts/setup-n8n.mjs development Back to the local dev server, every
//                                        email to the owner, then start.
//   node scripts/setup-n8n.mjs test-error  Deliberate failure: sends the alert
//                                        webhook an invalid alert, so the
//                                        Catch-All (99) emails the owner. n8n
//                                        runs error workflows only for real
//                                        (webhook/schedule) runs, not manual ones.
//
// Values are read from the .env files and never printed. Credentials get fixed
// ids, so the workflow files (which hold only ids and names) connect to them.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const APP_ENV = join(ROOT, ".env");
const N8N_DIR = join(ROOT, "n8n");
const N8N_ENV = join(N8N_DIR, ".env");
const CONTAINER = "budgi-n8n";
const OLD_CONTAINER = "n8n";
const VOLUME = "budgi_n8n_data";
const IMAGE = "n8nio/n8n:3.4.2";
const PRODUCTION_URL = "https://budgi-fawn.vercel.app";
// Sub-workflows first: n8n publishes a workflow only after the ones it calls
const WORKFLOWS = ["BudgiSendEmail01", "BudgiErrorHndl99", "BudgiCritAlert02", "BudgiDataRemind3", "BudgiWeeklyAI001"];
const REQUIRED = [
  "NGROK_AUTHTOKEN",
  "NGROK_DOMAIN",
  "BUDGI_BASE_URL",
  "BUDGI_APP_URL",
  "BUDGI_ADMIN_EMAIL",
  "BUDGI_FROM_EMAIL",
  "BREVO_SMTP_LOGIN",
  "BREVO_SMTP_KEY",
  "OPENAI_API_KEY",
  "BUDGI_API_KEY",
  "BUDGI_WEBHOOK_SECRET",
];

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

// --- .env files: read and update single lines, keep everything else ---------
function readEnv(file) {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (!match) continue;
    // Invisible direction marks (added by editors next to Hebrew) and quotes
    values[match[1]] = match[2].replace(/[‎‏‪-‮⁦-⁩]/g, "").trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

function setEnv(file, updates) {
  let lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  for (const [name, value] of Object.entries(updates)) {
    // Same marks readEnv ignores; every copy of the line, so no older duplicate
    // can win in docker compose
    const pattern = new RegExp(`^[\\s‎‏‪-‮⁦-⁩]*${name}\\s*=`);
    const first = lines.findIndex((l) => pattern.test(l));
    if (first >= 0) {
      lines = lines.filter((l, i) => i === first || !pattern.test(l));
      lines[first] = `${name}=${value}`;
    } else {
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      lines.push(`${name}=${value}`, "");
    }
  }
  writeFileSync(file, lines.join("\n"), { mode: 0o600 });
}

const secret = () => randomBytes(32).toString("base64url");

// --- docker ------------------------------------------------------------------
const docker = (args, options = {}) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
const dockerQuiet = (args) => {
  try {
    return docker(args).trim();
  } catch {
    return null;
  }
};

function requireDocker() {
  if (dockerQuiet(["info", "--format", "{{.ServerVersion}}"]) === null) fail("Docker לא פועל. פתח את Docker Desktop, חכה שיעלה, ונסה שוב.");
}

function waitForN8n() {
  for (let i = 0; i < 60; i++) {
    if (dockerQuiet(["exec", CONTAINER, "wget", "-qO-", "http://127.0.0.1:5678/healthz"])?.includes("ok")) return;
    execFileSync("sleep", ["2"]);
  }
  fail("n8n לא עלה תוך שתי דקות. בדוק ב-Docker Desktop את הלוג של budgi-n8n.");
}

// n8n CLI inside the running container; a different task-broker port, so it
// does not collide with the running n8n
const n8n = (...args) => docker(["exec", "-e", "N8N_RUNNERS_BROKER_PORT=5691", CONTAINER, "n8n", ...args]);

// --- commands ----------------------------------------------------------------
function secrets() {
  if (!existsSync(APP_ENV)) fail("לא נמצא קובץ .env בתיקיית הפרויקט.");
  const app = readEnv(APP_ENV);
  const appUpdates = {};
  if (!app.AUTOMATIONS_API_KEY) appUpdates.AUTOMATIONS_API_KEY = secret();
  if (!app.N8N_WEBHOOK_SECRET) appUpdates.N8N_WEBHOOK_SECRET = secret();
  if (!app.N8N_ALERT_WEBHOOK_URL) appUpdates.N8N_ALERT_WEBHOOK_URL = "http://localhost:5678/webhook/budgi-critical-alert";
  if (Object.keys(appUpdates).length) setEnv(APP_ENV, appUpdates);
  const merged = { ...app, ...appUpdates };

  if (!existsSync(N8N_ENV)) copyFileSync(join(N8N_DIR, ".env.example"), N8N_ENV);
  const current = readEnv(N8N_ENV);
  const n8nUpdates = {
    BUDGI_API_KEY: merged.AUTOMATIONS_API_KEY,
    BUDGI_WEBHOOK_SECRET: merged.N8N_WEBHOOK_SECRET,
  };
  if (!current.BUDGI_BASE_URL) n8nUpdates.BUDGI_BASE_URL = "http://host.docker.internal:3000";
  if (!current.BUDGI_APP_URL) n8nUpdates.BUDGI_APP_URL = "http://localhost:3000";
  if (!current.BUDGI_FROM_NAME) n8nUpdates.BUDGI_FROM_NAME = "Budgi";
  setEnv(N8N_ENV, n8nUpdates);

  console.log(`✓ .env: ${Object.keys(appUpdates).length ? `נוספו ${Object.keys(appUpdates).join(", ")}` : "הכול כבר קיים"}`);
  console.log("✓ n8n/.env: המפתחות המשותפים עודכנו");
  const missing = REQUIRED.filter((k) => !readEnv(N8N_ENV)[k]);
  if (missing.length) console.log(`• עוד צריך למלא ב-n8n/.env: ${missing.join(", ")}`);
}

function checkN8nEnv() {
  if (!existsSync(N8N_ENV)) fail("אין n8n/.env. הרץ קודם: node scripts/setup-n8n.mjs secrets");
  const env = readEnv(N8N_ENV);
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) fail(`חסר ב-n8n/.env: ${missing.join(", ")}`);
  if (/^https?:\/\//.test(env.NGROK_DOMAIN)) fail("ב-NGROK_DOMAIN כותבים רק את הכתובת, בלי https://");
  return env;
}

// First run: copy the data of the old "n8n" container (account, workflows,
// encryption key) into the new volume. The old container is not changed.
function moveOldData() {
  if (dockerQuiet(["volume", "inspect", VOLUME]) !== null) return;
  const old = dockerQuiet(["inspect", OLD_CONTAINER, "--format", "{{.State.Running}}"]);
  docker(["volume", "create", VOLUME]);
  if (old === null) {
    console.log("• לא נמצא container ישן של n8n; מתחילים n8n חדש");
    return;
  }
  if (old === "true") docker(["stop", OLD_CONTAINER]);
  const dir = mkdtempSync(join(tmpdir(), "budgi-n8n-"));
  try {
    docker(["cp", `${OLD_CONTAINER}:/home/node/.n8n`, dir]);
    docker([
      "run", "--rm", "--user", "root", "--entrypoint", "sh",
      "-v", `${VOLUME}:/data`, "-v", `${join(dir, ".n8n")}:/src:ro`,
      IMAGE, "-c", "cp -a /src/. /data/ && chown -R 1000:1000 /data",
    ]);
    console.log(`✓ הנתונים מה-container הישן "${OLD_CONTAINER}" הועתקו (הוא עצמו לא שונה ונשאר כבוי)`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function importAll(env) {
  const credentials = [
    { id: "BudgiApiKeyCred1", name: "Budgi API key", type: "httpHeaderAuth", data: { name: "Authorization", value: `Bearer ${env.BUDGI_API_KEY}` } },
    { id: "BudgiWebhookCrd1", name: "Budgi webhook secret", type: "httpHeaderAuth", data: { name: "x-budgi-webhook-secret", value: env.BUDGI_WEBHOOK_SECRET } },
    {
      id: "BrevoSmtpCred001",
      name: "Brevo SMTP",
      type: "smtp",
      data: { user: env.BREVO_SMTP_LOGIN, password: env.BREVO_SMTP_KEY, host: "smtp-relay.brevo.com", port: 587, secure: false },
    },
    { id: "OpenAiBudgiCred1", name: "OpenAI (n8n)", type: "openAiApi", data: { apiKey: env.OPENAI_API_KEY } },
  ];
  const dir = mkdtempSync(join(tmpdir(), "budgi-n8n-"));
  const file = join(dir, "credentials.json");
  const inside = "/tmp/budgi-credentials.json";
  try {
    writeFileSync(file, JSON.stringify(credentials), { mode: 0o600 });
    docker(["cp", file, `${CONTAINER}:${inside}`]);
    // The copy keeps this computer's owner; n8n runs as "node" inside
    docker(["exec", "-u", "root", CONTAINER, "chown", "node:node", inside]);
    n8n("import:credentials", `--input=${inside}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    dockerQuiet(["exec", CONTAINER, "rm", "-f", inside]);
  }
  console.log("✓ 4 Credentials (מפתח Budgi, סוד ה-Webhook, Brevo, OpenAI)");

  n8n("import:workflow", "--separate", "--input=/workflows");
  for (const id of WORKFLOWS) n8n("publish:workflow", `--id=${id}`);
  docker(["restart", CONTAINER]);
  waitForN8n();
  console.log(`✓ ${WORKFLOWS.length} Workflows יובאו ופורסמו`);
}

function start() {
  requireDocker();
  const env = checkN8nEnv();
  moveOldData();
  // The values from n8n/.env are passed explicitly too: they win over anything
  // docker compose would otherwise take from the shell
  docker(["compose", "up", "-d"], {
    cwd: N8N_DIR,
    env: {
      ...process.env,
      BUDGI_BASE_URL: env.BUDGI_BASE_URL,
      BUDGI_APP_URL: env.BUDGI_APP_URL,
      BUDGI_EMAIL_REDIRECT: env.BUDGI_EMAIL_REDIRECT ?? "",
    },
  });
  waitForN8n();
  // Production (no redirect) must really reach the container
  const redirectInContainer = dockerQuiet(["exec", CONTAINER, "printenv", "BUDGI_EMAIL_REDIRECT"]) ?? "";
  if (redirectInContainer !== (env.BUDGI_EMAIL_REDIRECT ?? "")) fail("הגדרת הפניית המיילים ב-n8n לא תואמת ל-n8n/.env. הרץ שוב את הפקודה.");
  console.log("✓ n8n ו-ngrok פועלים");
  importAll(env);
  console.log(`\nהעורך של n8n: https://${env.NGROK_DOMAIN}  (או במחשב הזה: http://localhost:5678)`);
}

function switchTo(target) {
  const env = checkN8nEnv();
  const production = target === "production";
  setEnv(N8N_ENV, {
    BUDGI_BASE_URL: production ? PRODUCTION_URL : "http://host.docker.internal:3000",
    BUDGI_APP_URL: production ? PRODUCTION_URL : "http://localhost:3000",
    // Production: real recipients. Development: everything to the owner.
    BUDGI_EMAIL_REDIRECT: production ? "" : env.BUDGI_ADMIN_EMAIL,
  });
  console.log(production ? `✓ n8n מכוון ל-Production (${PRODUCTION_URL}), בלי הפניית מיילים` : "✓ n8n מכוון לפיתוח המקומי, כל המיילים לבעלת המוצר");
  start();
}

async function testError() {
  const env = checkN8nEnv();
  const response = await fetch(`https://${env.NGROK_DOMAIN}/webhook/budgi-critical-alert`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-budgi-webhook-secret": env.BUDGI_WEBHOOK_SECRET },
    body: JSON.stringify({ test: "deliberate failure: missing alert details" }),
  });
  if (!response.ok) fail(`n8n לא קיבל את הבקשה (${response.status}). בדוק ש-n8n ו-ngrok פועלים.`);
  console.log("✓ נשלחה התראה שגויה בכוונה. תוך כדקה אמור להגיע מייל שגיאה ל-BUDGI_ADMIN_EMAIL.");
}

const command = process.argv[2];
if (command === "secrets") secrets();
else if (command === "start") start();
else if (command === "import") {
  requireDocker();
  importAll(checkN8nEnv());
} else if (command === "production" || command === "development") switchTo(command);
else if (command === "test-error") await testError();
else fail("שימוש: node scripts/setup-n8n.mjs secrets | start | import | production | development | test-error");
