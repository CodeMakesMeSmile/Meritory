import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import app from "../../apps/mobile/app.json" with { type: "json" };

const mobile = fileURLToPath(new URL("../../apps/mobile/", import.meta.url));
// The phone app's own packages, which only resolve from its folder
const load = createRequire(path.join(mobile, "package.json"));

/** The main screen's attributes in the Android app this config builds */
async function builtActivity(): Promise<Record<string, string>> {
  const { AndroidConfig, compileModsAsync } = load("expo/config-plugins");
  const config = await compileModsAsync(
    AndroidConfig.Orientation.withOrientation(structuredClone(app.expo)),
    { projectRoot: mobile, platforms: ["android"], introspect: true },
  );
  return AndroidConfig.Manifest.getMainActivityOrThrow(
    config._internal.modResults.android.manifest,
  ).$;
}

describe("turning the phone", () => {
  it("isn't locked to one way up", async () => {
    expect((await builtActivity())["android:screenOrientation"]).toBe(
      "unspecified",
    );
  });

  // Without these Android starts the screen again, and typed text is lost
  it("keeps the screen that's open", async () => {
    const kept = (await builtActivity())["android:configChanges"]?.split("|");
    expect(kept).toEqual(
      expect.arrayContaining([
        "orientation",
        "screenSize",
        "screenLayout",
        "smallestScreenSize",
      ]),
    );
  });
});
