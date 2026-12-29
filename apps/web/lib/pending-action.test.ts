import { ID_PATTERN } from "@meritory/content";
import { ATTACKS } from "@meritory/security-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingActions,
  savePendingAction,
  savePendingDelete,
  savePendingEmail,
  savePendingMethod,
  savePendingReset,
  takePendingAction,
  takePendingDelete,
  takePendingEmail,
  takePendingMethod,
  takePendingReset,
} from "./pending-action.ts";

const KEY = "meritory.pending-session-action";
const ID = "0b6f3c1e-8a3d-4f7a-9c2e-5d1b7e9f0a12";

describe("pending sign-out", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps a waiting link apart from a waiting sign-out", () => {
    savePendingAction({ kind: "others" });
    savePendingMethod({ kind: "unlink", provider: "github" });
    expect(takePendingMethod()).toEqual({ kind: "unlink", provider: "github" });
    expect(takePendingMethod()).toBeNull();
    expect(takePendingAction()).toEqual({ kind: "others" });
  });

  it.each([
    { kind: "add-passkey" as const },
    { kind: "delete-passkey" as const, id: ID },
  ])("brings back a waiting %j", (action) => {
    savePendingMethod(action);
    expect(takePendingMethod()).toEqual(action);
    expect(takePendingMethod()).toBeNull();
  });

  it.each([
    { kind: "delete-passkey" },
    { kind: "delete-passkey", id: "../../me" },
    { kind: "link", provider: "gitlab" },
    { kind: "delete", provider: "github" },
    { kind: "unlink" },
  ])("ignores a malformed waiting link %j", (saved) => {
    store.set("meritory.pending-method-action", JSON.stringify(saved));
    expect(takePendingMethod()).toBeNull();
  });

  it("forgets every waiting action once a confirm is cancelled or fails", () => {
    savePendingAction({ kind: "others" });
    savePendingMethod({ kind: "unlink", provider: "github" });
    savePendingDelete();
    savePendingEmail("rowan@meritory.test");
    savePendingReset("dsa");
    clearPendingActions();
    expect(store.size).toBe(0);
    expect(takePendingDelete()).toBe(false);
  });

  it("comes back once, then is gone", () => {
    savePendingAction({ kind: "one", id: ID });
    expect(takePendingAction()).toEqual({ kind: "one", id: ID });
    expect(takePendingAction()).toBeNull();
    savePendingAction({ kind: "others" });
    expect(takePendingAction()).toEqual({ kind: "others" });
  });

  it.each([
    "not json",
    "null",
    '{"kind":"one","id":"../../admin"}',
    '{"kind":"one","id":42}',
    '{"kind":"everyone"}',
  ])("ignores a saved value of %s and clears it", (raw) => {
    store.set(KEY, raw);
    expect(takePendingAction()).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("keeps only the fields it knows", () => {
    store.set(KEY, JSON.stringify({ kind: "others", id: ID, extra: true }));
    expect(takePendingAction()).toEqual({ kind: "others" });
  });

  it("carries on without storage", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("sessionStorage", {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    expect(() => savePendingAction({ kind: "others" })).not.toThrow();
    expect(takePendingAction()).toBeNull();
  });
});

describe("pending email change", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("gives a waiting deletion back once, apart from the others", () => {
    savePendingEmail("new@meritory.test");
    expect(takePendingDelete()).toBe(false);
    savePendingDelete();
    expect(takePendingDelete()).toBe(true);
    expect(takePendingDelete()).toBe(false);
    expect(takePendingEmail()).toBe("new@meritory.test");
  });

  it.each([{ kind: "others" }, { kind: "Delete" }, "delete", null])(
    "ignores a malformed waiting deletion %j",
    (saved) => {
      store.set("meritory.pending-delete-account", JSON.stringify(saved));
      expect(takePendingDelete()).toBe(false);
    },
  );

  it("gives the address back once", () => {
    savePendingEmail("new@meritory.test");
    expect(takePendingEmail()).toBe("new@meritory.test");
    expect(takePendingEmail()).toBeNull();
  });

  it.each([{ email: "not an email" }, { email: 42 }, {}, null])(
    "ignores a malformed waiting change %j",
    (saved) => {
      store.set("meritory.pending-email-change", JSON.stringify(saved));
      expect(takePendingEmail()).toBeNull();
    },
  );
});

describe("pending reset", () => {
  const KEY = "meritory.pending-reset-progress";
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each(["dsa", "system-design", null])("gives %j back once", (trackId) => {
    savePendingReset(trackId);
    expect(takePendingReset()).toEqual({ trackId });
    expect(takePendingReset()).toBeNull();
  });

  it.each([
    "not json",
    "null",
    "[]",
    '"everything"',
    '{"kind":"track"}',
    '{"kind":"track","trackId":null}',
    '{"kind":"track","trackId":["dsa"]}',
    '{"kind":"track","trackId":"*"}',
    `{"kind":"track","trackId":"${"a".repeat(81)}"}`,
    '{"kind":"Everything"}',
    '{"trackId":"dsa"}',
  ])("ignores a saved value of %s and clears it", (raw) => {
    store.set(KEY, raw);
    expect(takePendingReset()).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("refuses every attack string as a track", () => {
    for (const trackId of ATTACKS) {
      store.set(KEY, JSON.stringify({ kind: "track", trackId }));
      expect(takePendingReset(), trackId).toBeNull();
    }
  });

  it("takes the ids the content's own rule takes", () => {
    const rule = new RegExp(ID_PATTERN);
    for (const id of ["dsa", "a-1", "-a", "a-", "a--b", "A", "a.b", ""]) {
      store.set(KEY, JSON.stringify({ kind: "track", trackId: id }));
      expect(takePendingReset() !== null, id).toBe(rule.test(id));
    }
  });
});
