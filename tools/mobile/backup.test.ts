import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import app from "../../apps/mobile/app.json" with { type: "json" };

const mobile = fileURLToPath(new URL("../../apps/mobile/", import.meta.url));
// The phone app's own packages, which only resolve from its folder
const load = createRequire(path.join(mobile, "package.json"));
const library = path.dirname(load.resolve("expo-secure-store/package.json"));

/** The rules one block sets: what a backup may hold, and what it leaves out */
function rules(file: string, block: string) {
  const xml = readFileSync(
    path.join(library, "android/src/main/res/xml", file),
    "utf8",
  );
  const [, body = ""] =
    new RegExp(`<${block}>([\\s\\S]*?)</${block}>`).exec(xml) ?? [];
  const list = (kind: string) =>
    [
      ...body.matchAll(
        new RegExp(`<${kind} domain="([^"]+)" path="([^"]+)"`, "g"),
      ),
    ].map((match) => `${match[1]}:${match[2]}`);
  return { include: list("include"), exclude: list("exclude") };
}

/** The main application's attributes in the Android app this config builds */
async function builtApplication(): Promise<Record<string, string>> {
  const { AndroidConfig, compileModsAsync } = load("expo/config-plugins");
  const plugin = load("expo-secure-store/app.plugin.js");
  const entry = app.expo.plugins.find(
    (item) => (Array.isArray(item) ? item[0] : item) === "expo-secure-store",
  );
  if (!entry) return {};
  const config = await compileModsAsync(
    (plugin.default ?? plugin)(
      structuredClone(app.expo),
      Array.isArray(entry) ? entry[1] : undefined,
    ),
    { projectRoot: mobile, platforms: ["android"], introspect: true },
  );
  return AndroidConfig.Manifest.getMainApplicationOrThrow(
    config._internal.modResults.android.manifest,
  ).$;
}

// Lessons, saved cards, and held reviews are files. Once a rule includes
// something, Android backs up that and nothing else, so no file leaves the phone.
describe("what an Android backup of the phone app may hold", () => {
  it.each([
    [
      "Android 11 and older",
      "secure_store_backup_rules.xml",
      "full-backup-content",
    ],
    ["the cloud", "secure_store_data_extraction_rules.xml", "cloud-backup"],
    [
      "a new phone",
      "secure_store_data_extraction_rules.xml",
      "device-transfer",
    ],
  ])("is settings without the sign-in, for %s", (_name, file, block) => {
    expect(rules(file, block)).toEqual({
      include: ["sharedpref:."],
      exclude: ["sharedpref:SecureStore"],
    });
  });

  it("follows those rules in the app that gets built", async () => {
    expect(await builtApplication()).toMatchObject({
      "android:fullBackupContent": "@xml/secure_store_backup_rules",
      "android:dataExtractionRules": "@xml/secure_store_data_extraction_rules",
    });
  });
});
