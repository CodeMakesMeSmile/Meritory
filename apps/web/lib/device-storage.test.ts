import { afterEach, describe, expect, it, vi } from "vitest";
import { readTime, writeTime } from "./active-time.ts";
import { readCode, takeOldLanguage, writeCode } from "./code.ts";
import { readKeptCode, writeKeptCode } from "./code-rehearsal.ts";
import { NO_ANSWERS, readOpenDebrief, writeOpenDebrief } from "./debrief.ts";
import {
  claimDrafts,
  clearDrafts,
  clearProgress,
  lastReset,
  readStoppedAt,
  shortcutsOn,
  watchResets,
  writeStoppedAt,
} from "./device-storage.ts";
import { EMPTY_DRAFT, readDraft, writeDraft } from "./practice.ts";
import { readRehearsals, startRun, writeRehearsals } from "./rehearsal.ts";

function memoryStorage(entries: Record<string, string>) {
  const store = new Map(Object.entries(entries));
  return {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    keys: () => [...store.keys()],
  };
}

describe("where recall stopped", () => {
  afterEach(() => vi.unstubAllGlobals());

  const evening = new Date(2026, 10, 22, 21, 0);

  it("shows the same recall day, up to 4 a.m.", () => {
    vi.stubGlobal("window", { sessionStorage: memoryStorage({}) });
    writeStoppedAt({ done: 4, total: 10 }, evening);
    expect(readStoppedAt(new Date(2026, 10, 23, 3, 59))).toEqual({
      done: 4,
      total: 10,
    });
  });

  it("is gone the next recall day", () => {
    vi.stubGlobal("window", { sessionStorage: memoryStorage({}) });
    writeStoppedAt({ done: 4, total: 10 }, evening);
    expect(readStoppedAt(new Date(2026, 10, 23, 4, 0))).toBeNull();
  });

  it("is cleared with the drafts", () => {
    const session = memoryStorage({});
    vi.stubGlobal("window", {
      sessionStorage: session,
      localStorage: memoryStorage({}),
    });
    writeStoppedAt({ done: 4, total: 10 }, evening);
    clearDrafts();
    expect(session.keys()).toEqual([]);
  });
});

describe("claimDrafts", () => {
  afterEach(() => vi.unstubAllGlobals());

  const drafts = (owner?: string) =>
    memoryStorage({
      "meritory.practice.dsa.two-sum.v1": "{}",
      ...(owner ? { "meritory.owner": owner } : {}),
    });

  it("keeps the same account's drafts", () => {
    const storage = drafts("anna");
    vi.stubGlobal("window", { localStorage: storage });
    claimDrafts("anna");
    expect(storage.keys()).toContain("meritory.practice.dsa.two-sum.v1");
  });

  it("forgets drafts another account left behind", () => {
    const storage = drafts("anna");
    vi.stubGlobal("window", { localStorage: storage });
    claimDrafts("ben");
    expect(storage.keys()).toEqual(["meritory.owner"]);
    expect(storage.getItem("meritory.owner")).toBe("ben");
  });

  it("keeps drafts from before owners were recorded", () => {
    const storage = drafts();
    vi.stubGlobal("window", { localStorage: storage });
    claimDrafts("anna");
    expect(storage.keys()).toContain("meritory.practice.dsa.two-sum.v1");
    expect(storage.getItem("meritory.owner")).toBe("anna");
  });
});

describe("clearDrafts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("removes practice, code, and rehearsal drafts, and nothing else", () => {
    const storage = memoryStorage({
      "meritory.practice.dsa.two-sum.v1": "{}",
      "meritory.code.dsa.two-sum.python": "class Solution: ...",
      "meritory.code.language": "python",
      "meritory.rehearsal.system-design.unified-api.v1": "{}",
      "meritory.shortcuts": "off",
      "other.site": "kept",
    });
    vi.stubGlobal("window", { localStorage: storage });
    clearDrafts();
    expect(storage.keys()).toEqual(["meritory.shortcuts", "other.site"]);
  });

  it("does nothing when storage is blocked", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(() => clearDrafts()).not.toThrow();
  });
});

const SESSION = "0b6f3c1e-8a3d-4f7a-9c2e-5d1b7e9f0a12";

/** Every kind of work a practice page keeps, written the way the pages write it */
function fill(trackId: string) {
  const draft = { ...EMPTY_DRAFT, answer: "mine" };
  writeDraft(trackId, "ex", 1, draft);
  writeDraft(`mixed.${trackId}`, "ex", 1, draft);
  writeCode(trackId, "ex", "python", "pass");
  writeCode(`mixed.${trackId}`, "ex", "typescript", "let a");
  const run = startRun({ id: SESSION, startedAt: 1000, endsAt: 61_000 });
  writeRehearsals(trackId, "ex", 1, { current: run, past: [] });
  writeKeptCode(trackId, "ex", {
    sessionId: SESSION,
    language: "python",
    codes: { python: "pass" },
  });
  const time = {
    ms: 5000,
    firstPass: null,
    session: SESSION,
    sentMs: 0,
    pending: { id: SESSION, seconds: 5 },
  };
  for (const mode of ["practice", "rehearsal", "mixed"] as const) {
    writeOpenDebrief(trackId, "ex", mode, {
      sessionId: SESSION,
      answers: NO_ANSWERS,
      scores: {},
    });
    writeTime(trackId, "ex", mode, time);
  }
}

const KINDS = 12;

const SETTINGS = {
  "meritory.shortcuts": "off",
  "meritory.owner": "a-1",
  "meritory.code.language": "python",
  "meritory.clock-ahead": "40",
  "meritory.passkey-tab": "abc",
  "other.site": "kept",
};

/** A tab with its own events, so another tab's reset can be heard */
function tab(local = memoryStorage({ ...SETTINGS })) {
  const page = Object.assign(new EventTarget(), {
    localStorage: local,
    sessionStorage: memoryStorage({}),
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", document);
  return { page, document, local };
}

describe("clearProgress", () => {
  afterEach(() => vi.unstubAllGlobals());

  const work = (storage: ReturnType<typeof memoryStorage>, trackId: string) =>
    storage.keys().filter((key) => key.split(".").includes(trackId));

  it("clears everything kept for one track, mixed practice too, and no other track's", () => {
    const { local } = tab();
    // Ids that start or end like the one being reset
    for (const track of ["dsa", "dsa-2", "my-dsa", "system-design"]) {
      fill(track);
    }
    expect(work(local, "dsa")).toHaveLength(KINDS);
    clearProgress("dsa");
    expect(work(local, "dsa")).toEqual([]);
    for (const track of ["dsa-2", "my-dsa", "system-design"]) {
      expect(work(local, track), track).toHaveLength(KINDS);
    }
  });

  it("isn't fooled by an exercise named like the track", () => {
    const { local } = tab();
    writeCode("system-design", "dsa", "python", "pass");
    writeCode("mixed.system-design", "dsa", "python", "pass");
    clearProgress("dsa");
    expect(work(local, "system-design")).toHaveLength(2);
  });

  it("clears every track for everything, and keeps the settings and the owner", () => {
    const { local } = tab();
    fill("dsa");
    fill("system-design");
    clearProgress(null);
    expect(local.keys()).toEqual([...Object.keys(SETTINGS), "meritory.resets"]);
    for (const [key, value] of Object.entries(SETTINGS)) {
      expect(local.getItem(key), key).toBe(value);
    }
    expect(shortcutsOn()).toBe(false);
    expect(takeOldLanguage()).toBe("python");
  });

  it.each(["dsa", null])("forgets where recall stopped after %j", (trackId) => {
    const { page } = tab();
    writeStoppedAt({ done: 4, total: 10 });
    expect(readStoppedAt()).not.toBeNull();
    clearProgress(trackId);
    expect(page.sessionStorage.keys()).toEqual([]);
    expect(readStoppedAt()).toBeNull();
  });

  it("drops the count another tab kept, or a sitting from before writes after", () => {
    const { page } = tab();
    const began = lastReset();
    writeStoppedAt({ done: 4, total: 10 });
    const kept = page.sessionStorage.getItem("meritory.recall.stopped") ?? "";
    clearProgress("dsa");
    page.sessionStorage.setItem("meritory.recall.stopped", kept);
    expect(readStoppedAt()).toBeNull();
    writeStoppedAt({ done: 5, total: 10 }, new Date(), began);
    expect(readStoppedAt()).toBeNull();
    // A sitting that began after the reset counts again
    writeStoppedAt({ done: 1, total: 10 });
    expect(readStoppedAt()).toEqual({ done: 1, total: 10 });
  });

  it("does nothing when storage is blocked", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(() => clearProgress("dsa")).not.toThrow();
  });
});

describe("a practice page still open during a reset", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is told, and can't write the old work back", () => {
    const { page, local } = tab();
    const onReset = vi.fn();
    const stop = watchResets("dsa", onReset);
    fill("dsa");
    clearProgress("dsa");
    page.dispatchEvent(new Event("storage"));
    expect(onReset).toHaveBeenCalledOnce();
    // Its timers, its last save, and a late answer to a time beacon all write
    fill("dsa");
    expect(local.keys().filter((key) => key.includes(".dsa."))).toEqual([]);
    expect(readDraft("dsa", "ex", 1)).toEqual(EMPTY_DRAFT);
    expect(readCode("dsa", "ex", "python")).toBeNull();
    expect(readKeptCode("dsa", "ex")).toBeNull();
    expect(readRehearsals("dsa", "ex", 1).current).toBeNull();
    expect(readOpenDebrief("dsa", "ex", "practice")).toBeNull();
    expect(readTime("dsa", "ex", "practice").pending).toBeNull();
    stop();
  });

  it("hears a reset of everything", () => {
    const { page } = tab();
    const onReset = vi.fn();
    const stop = watchResets("dsa", onReset);
    clearProgress(null);
    page.dispatchEvent(new Event("storage"));
    expect(onReset).toHaveBeenCalledOnce();
    stop();
  });

  it("carries on when another track was reset", () => {
    const { page, local } = tab();
    const onReset = vi.fn();
    const stop = watchResets("dsa", onReset);
    clearProgress("system-design");
    page.dispatchEvent(new Event("storage"));
    fill("dsa");
    expect(onReset).not.toHaveBeenCalled();
    expect(local.keys().filter((key) => key.includes(".dsa."))).toHaveLength(
      KINDS,
    );
    stop();
  });

  it("finds out when it wakes, if it slept through the reset", () => {
    const { page, document } = tab();
    const onReset = vi.fn();
    const stop = watchResets("dsa", onReset);
    clearProgress("dsa");
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onReset).not.toHaveBeenCalled();
    document.visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    page.dispatchEvent(new Event("pageshow"));
    expect(onReset).toHaveBeenCalledTimes(2);
    stop();
    page.dispatchEvent(new Event("storage"));
    expect(onReset).toHaveBeenCalledTimes(2);
  });

  it("keeps new work once the page has loaded again", () => {
    const { local } = tab();
    watchResets("dsa", () => {})();
    clearProgress("dsa");
    watchResets("dsa", () => {})();
    writeCode("dsa", "ex", "python", "new");
    expect(local.getItem("meritory.code.dsa.ex.python")).toBe("new");
  });

  it("tells two resets apart when the clock goes back", () => {
    tab();
    clearProgress("dsa", 5000);
    const onReset = vi.fn();
    const stop = watchResets("dsa", onReset);
    clearProgress("dsa", 100);
    window.dispatchEvent(new Event("storage"));
    expect(onReset).toHaveBeenCalledOnce();
    stop();
  });

  it.each(["not json", "null", "[]", '{"dsa":"x"}', '{"*":-1.5}'])(
    "reads a broken record of resets, %s, as none",
    (raw) => {
      const { local } = tab();
      local.setItem("meritory.resets", raw);
      expect(lastReset()).toBe(0);
    },
  );
});
