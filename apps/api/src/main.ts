import {
  API_PREFIX,
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
} from "@meritory/contracts";
import {
  createAccountDeletion,
  createAccountSessions,
  createAiLedger,
  createAiService,
  createApprovalStore,
  createAuth,
  createBoss,
  createBreachCheck,
  createCompanyStore,
  createDatabase,
  createDataExport,
  createJobStore,
  createMarkStore,
  createMistakeStore,
  createPracticeEmailStore,
  createPracticeStore,
  createQueuedMailer,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createSessionLookup,
  createSignInMethods,
  createSkillRequestStore,
  createStampStore,
  createUnsubscribeLinks,
  isOwner,
  readAiSettings,
} from "@meritory/server";
import { buildApp } from "./app.ts";
import { createCodeRunner } from "./code.ts";
import { edgeOnly, readConfig } from "./config.ts";
import { loadContent } from "./content.ts";
import { loggerOptions } from "./request-log.ts";

const config = readConfig(process.env);
// Before anything connects, so a bad bundle stops the start cleanly
const content = await loadContent(config.contentBundlePath).catch(
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
// Loaded only where lessons are held back, so nothing else needs the file
const sample =
  config.lessonsFor === "approved"
    ? await loadContent(config.sampleBundlePath).catch((error: Error) => {
        console.error(error.message);
        process.exit(1);
      })
    : undefined;
const database = createDatabase(config.databaseUrl);
const boss = createBoss({
  url: config.databaseUrl,
  onError: (err) => app.log.error({ err }, "queue error"),
});
// The worker sends them, with retries
const mailer = createQueuedMailer(boss, config.mailJobKey);
const log = {
  error: (details: object, message: string) => app.log.error(details, message),
  warn: (details: object, message: string) => app.log.warn(details, message),
};
const auth = createAuth({
  db: database.db,
  secret: config.authSecret,
  baseUrl: `${config.publicApiUrl}${API_PREFIX}/auth`,
  webOrigin: config.webOrigin,
  appScheme: config.appScheme,
  expoGoScheme: config.expoGoScheme,
  ipAddressHeaders: config.ipAddressHeaders,
  trustedProxies: config.trustedProxies,
  mailer,
  providers: config.providers,
  log,
  breachCheck: config.breachCheck
    ? createBreachCheck({
        onUnavailable: (reason) =>
          app.log.warn({ reason }, "breached password check unavailable"),
      })
    : undefined,
});
const recall = createRecallStore(database.db);
// Made from the same key as the worker's, which signs the links it puts in mail
const unsubscribeLinks = createUnsubscribeLinks(
  config.mailJobKey,
  config.publicApiUrl,
);
const aiSettings = readAiSettings(process.env);
const app = await buildApp(
  {
    pingDatabase: database.ping,
    unsubscribe: {
      readUnsubscribe: unsubscribeLinks.read,
      turnOffEmail: createPracticeEmailStore(database.db).turnOff,
      edgeIpHeaders: edgeOnly(config.ipAddressHeaders),
    },
    handleAuth: auth.handler,
    publicApiUrl: config.publicApiUrl,
    webOrigin: config.webOrigin,
    accountSessions: createAccountSessions(database.db, auth),
    signInMethods: createSignInMethods({
      db: database.db,
      mailer,
      webOrigin: config.webOrigin,
      providers: config.providers,
      log,
    }),
    isOwner: (email) => isOwner(email, aiSettings),
    accountDeletion: createAccountDeletion({
      db: database.db,
      auth,
      mailer,
      webOrigin: config.webOrigin,
      log,
    }),
    dataExport: createDataExport(database.db),
    currentSession: createSessionLookup(auth),
    content,
    sample,
    approvals: createApprovalStore(database.db),
    recall,
    practice: createPracticeStore(database.db, {
      maxRuns: MAX_RUNS,
      deadlineGraceMs: DEADLINE_GRACE_MS,
      listed: LISTED_SESSIONS,
    }),
    mistakes: createMistakeStore(database.db),
    marks: createMarkStore(database.db),
    record: createRecordStore(database.db),
    ranks: createRankStore(database.db),
    stamps: createStampStore(database.db),
    jobs: createJobStore(database.db),
    skillRequests: createSkillRequestStore(database.db),
    companyFacts: createCompanyStore(database.db),
    codeRunner: config.runner && createCodeRunner(config.runner),
    // The API only adds AI jobs, and never holds the provider key
    ai: createAiService({
      boss,
      ledger: createAiLedger(database.db),
      settings: aiSettings,
      now: () => new Date(),
    }),
  },
  { logger: loggerOptions(config.logLevel) },
);

// Close HTTP before the database so in-flight requests finish. Force exit after 10s.
async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  await boss.stop({ graceful: false });
  await database.close();
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

// Fails fast if the migrate step hasn't set up the queue
await boss.start();
// Lessons only change with a restart, so cards a started chapter gained join here
const added = await recall.addGainedCards(content.chapters, new Date());
if (added > 0) app.log.info({ added }, "added new cards to started chapters");
await app.listen({ port: config.port, host: config.host });
