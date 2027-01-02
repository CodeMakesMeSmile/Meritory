import { loadContent } from "./content.ts";

// infra/staging/deploy.sh runs this in a new image before it replaces the running one
const file = process.argv[2] ?? "";
try {
  const { hash } = await loadContent(file);
  console.log(`The api can read the lessons, and sends them with hash ${hash}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
