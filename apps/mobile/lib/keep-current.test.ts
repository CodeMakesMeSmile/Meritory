import type { AppStateStatus } from "react-native";
import { describe, expect, it } from "vitest";
import { keepCurrent, newestLoad, type Turn } from "./keep-current";

function fakeApp() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  return {
    addEventListener(
      _type: "change",
      listener: (state: AppStateStatus) => void,
    ) {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
    become(state: AppStateStatus) {
      for (const listener of listeners) listener(state);
    },
  };
}

describe("keepCurrent", () => {
  it("loads once when the screen opens", () => {
    const loads: boolean[] = [];
    keepCurrent(fakeApp(), (returned) => loads.push(returned));
    expect(loads).toEqual([false]);
  });

  it("loads again each time the app comes back, and not when it leaves", () => {
    const app = fakeApp();
    const loads: boolean[] = [];
    keepCurrent(app, (returned) => loads.push(returned));
    app.become("background");
    expect(loads).toEqual([false]);
    app.become("active");
    app.become("background");
    app.become("active");
    expect(loads).toEqual([false, true, true]);
  });

  it("stops when the screen closes", () => {
    const app = fakeApp();
    const loads: boolean[] = [];
    const close = keepCurrent(app, (returned) => loads.push(returned));
    close();
    app.become("active");
    expect(loads).toEqual([false]);
  });
});

describe("newestLoad", () => {
  /** A load that ends when the test says so, and keeps the turn it was given */
  function held() {
    const turns: Turn[] = [];
    const ends: (() => void)[] = [];
    return {
      turns,
      ends,
      load: (turn: Turn) => {
        turns.push(turn);
        return new Promise<void>((resolve) => ends.push(resolve));
      },
    };
  }

  it("makes an older load that ends late change nothing", () => {
    const { turns, load } = held();
    const reload = newestLoad();
    void reload(load);
    expect(turns[0]?.latest()).toBe(true);
    void reload(load, true);
    expect(turns[0]?.latest()).toBe(false);
    expect(turns[1]?.latest()).toBe(true);
  });

  it("is quiet on the way back once the screen has loaded", async () => {
    const { turns, ends, load } = held();
    const reload = newestLoad();
    const opened = reload(load);
    ends[0]?.();
    await opened;
    void reload(load, true);
    expect(turns.map((turn) => turn.quiet)).toEqual([false, true]);
  });

  it("isn't quiet when it replaces a load someone is waiting on", async () => {
    const { turns, ends, load } = held();
    const reload = newestLoad();
    const opened = reload(load);
    const returned = reload(load, true);
    // The older one ends first, and the wait isn't over yet
    ends[0]?.();
    await opened;
    const again = reload(load, true);
    expect(turns.map((turn) => turn.quiet)).toEqual([false, false, false]);
    ends[1]?.();
    ends[2]?.();
    await Promise.all([returned, again]);
    void reload(load, true);
    expect(turns[3]?.quiet).toBe(true);
  });

  it("goes back to quiet after a load that throws", async () => {
    const { turns, load } = held();
    const reload = newestLoad();
    await expect(
      reload(() => Promise.reject(new Error("no network"))),
    ).rejects.toThrow("no network");
    void reload(load, true);
    expect(turns[0]?.quiet).toBe(true);
  });
});
