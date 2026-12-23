import { createProvider, providerPrices, readAiConfig } from "@meritory/ai";
import {
  createAiLedger,
  createBoss,
  createDatabase,
  createSmtpMailer,
  loggedError,
  PURGE_INTERVAL_MS,
  purgeExpired,
  readAiSettings,
  readMailKey,
  readSmtpConfig,
  startAiWorker,
  startMailWorker,
} from "@meritory/server";
import pino from "pino";

const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  serializers: { err: loggedError },
});
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  log.fatal("DATABASE_URL is not set. Copy .env.example to .env first.");
  process.exit(1);
}

const key = readMailKey(process.env.MAIL_JOB_KEY);
// Only the worker is given the provider key
const aiConfig = readAiConfig(process.env);
const aiProvider = createProvider(aiConfig, process.env);
const aiPrices = providerPrices(aiConfig, process.env);
const aiSettings = readAiSettings(process.env);
const boss = createBoss({
  url: databaseUrl,
  worker: true,
  onError: (err) => log.error({ err }, "queue error"),
});
boss.on("warning", ({ message }) => log.warn({ message }, "queue warning"));
const database = createDatabase(databaseUrl);

// Counts only, since the rows hold hashed emails and user ids
const purge = () =>
  purgeExpired(database.db)
    .then((removed) => log.info(removed, "expired sign-in rows removed"))
    .catch((err: unknown) => log.error({ err }, "purge failed"));

async function shutdown(signal: string) {
  log.info({ signal }, "shutting down");
  setTimeout(() => process.exit(1), 55_000).unref();
  // Longer than SEND_DEADLINE_MS, so a send in progress ends before the worker does
  await boss.stop({ graceful: true, timeout: 50_000 });
  await database.close();
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

// Fails fast if the migrate step hasn't set up the queue
await boss.start();
await startMailWorker({
  boss,
  key,
  mailer: createSmtpMailer(readSmtpConfig(process.env)),
  log,
});
await startAiWorker({
  boss,
  provider: aiProvider,
  prices: aiPrices,
  ledger: createAiLedger(database.db),
  settings: aiSettings,
  log,
  now: () => new Date(),
});
void purge();
setInterval(() => void purge(), PURGE_INTERVAL_MS).unref();
log.info(
  { aiProvider: aiProvider.name, aiModel: aiProvider.model },
  "worker started",
);
