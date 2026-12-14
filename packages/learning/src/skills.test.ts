import { describe, expect, it } from "vitest";
import { addDays, recallDate } from "./interview.ts";
import {
  type CardAnswer,
  type CardHistory,
  cardHistories,
  type SkillEvidence,
  skillStanding,
} from "./skills.ts";

const at = (iso: string) => new Date(iso);
const TORONTO = "America/Toronto";
const TODAY = "2026-12-03";
const FIRST = "2026-11-01";

/** A card answered on these days after the first, with misses marked */
function card(...days: (number | [number, "missed"])[]): CardHistory {
  return {
    days: days.map((entry) => {
      const [day, missed] = Array.isArray(entry) ? entry : [entry];
      return { day: addDays(FIRST, day), recalled: !missed };
    }),
    dueAt: at("2026-12-01T12:00:00Z"),
  };
}

const standing = (over: Partial<SkillEvidence>, today = TODAY) =>
  skillStanding(
    { cards: [], hasExercise: true, practised: false, passed: false, ...over },
    today,
    (time) => recallDate(time, "UTC"),
  );

const PASSED = { practised: true, passed: true };

describe("skillStanding", () => {
  it("is Unseen until a card is answered or an exercise is done", () => {
    const cards = [undefined, undefined];
    expect(standing({ cards })).toMatchObject({
      level: "unseen",
      recall: { cards: 2, unanswered: 2, steady: 0, days: 0 },
    });
    expect(standing({ cards, practised: true }).level).toBe("learning");
    expect(standing({ cards: [card(0), undefined] }).level).toBe("learning");
  });

  it("is Independent once every card has 3 recalled days and an exercise passed", () => {
    const cards = [card(0, 2, 9), card(0, 3, 8, 20)];
    expect(standing({ cards, ...PASSED })).toMatchObject({
      level: "independent",
      downFrom: null,
      recall: { steady: 2, days: 3 },
    });
    expect(standing({ cards, practised: true }).level).toBe("learning");
    expect(
      standing({ cards: [card(0, 2), ...cards], ...PASSED }),
    ).toMatchObject({ level: "learning", recall: { steady: 2, days: 2 } });
  });

  it("doesn't count missed days toward the 3", () => {
    const cards = [card(0, [2, "missed"], 4)];
    expect(standing({ cards, ...PASSED }).level).toBe("learning");
  });

  it("uses recall alone for a skill with no exercise", () => {
    const cards = [card(0, 2, 9)];
    expect(standing({ cards, hasExercise: false }).level).toBe("independent");
    // The same skill once an exercise is written for it
    expect(standing({ cards, hasExercise: true }).level).toBe("learning");
  });

  it("is Retained once every card is recalled 30 days after its first answer", () => {
    const kept = card(0, 5, 12, 30);
    expect(standing({ cards: [kept], ...PASSED }).level).toBe("retained");
    const early = card(0, 5, 12, 29);
    expect(standing({ cards: [kept, early], ...PASSED }).level).toBe(
      "independent",
    );
    const missed = card(0, 5, 12, [30, "missed"], 31);
    expect(standing({ cards: [missed], ...PASSED }).level).toBe("retained");
  });

  it("drops one level for a miss, and comes back after a later day", () => {
    const missed = card(0, 5, 12, [20, "missed"]);
    expect(standing({ cards: [missed], ...PASSED })).toMatchObject({
      level: "learning",
      downFrom: "independent",
      recall: { missed: 1, missedOn: "2026-11-21", retainedFrom: null },
    });
    const recovered = card(0, 5, 12, [20, "missed"], 21);
    expect(standing({ cards: [recovered], ...PASSED })).toMatchObject({
      level: "independent",
      downFrom: null,
      recall: { missed: 0, missedOn: null },
    });
  });

  it("drops only one level for several misses, and never below Learning", () => {
    const lapsed = card(0, 5, 12, 30, [31, "missed"]);
    expect(
      standing({ cards: [lapsed, lapsed, lapsed], ...PASSED }),
    ).toMatchObject({
      level: "independent",
      downFrom: "retained",
      recall: { missed: 3, retainedFrom: null },
    });
    expect(standing({ cards: [card([0, "missed"])] })).toMatchObject({
      level: "learning",
      downFrom: null,
    });
  });

  it("goes back to Learning when a card is added, and counts it", () => {
    const kept = card(0, 5, 12, 30);
    expect(standing({ cards: [kept, undefined], ...PASSED })).toMatchObject({
      level: "learning",
      downFrom: null,
      recall: { cards: 2, unanswered: 1, steady: 1, days: 0 },
    });
  });

  describe("the first day a skill could be Retained", () => {
    const from = (history: CardHistory, today = TODAY) =>
      standing({ cards: [history], ...PASSED }, today).recall.retainedFrom;

    it("is 30 days after the first answer", () => {
      expect(from(card(10, 15, 20))).toBe("2026-12-11");
    });

    it("waits for the card's due day", () => {
      const dueAt = at("2026-12-20T12:00:00Z");
      expect(from({ ...card(10, 15, 20), dueAt })).toBe("2026-12-20");
    });

    it("is today for an overdue card", () => {
      expect(from(card(0, 5, 12))).toBe(TODAY);
    });

    it("takes the latest card, leaving out ones already kept", () => {
      const cards = [card(0, 5, 12, 30), card(8, 12, 20), card(10, 15, 20)];
      expect(standing({ cards, ...PASSED }).recall.retainedFrom).toBe(
        "2026-12-11",
      );
    });
  });
});

describe("cardHistories", () => {
  const answer = (
    iso: string,
    recalled = true,
    over: Partial<CardAnswer> = {},
  ): CardAnswer => ({
    card: "a",
    at: at(iso),
    recalled,
    dueAt: at("2026-12-10T12:00:00Z"),
    ...over,
  });

  const days = (answers: CardAnswer[], timeZone = TORONTO, startHour = 4) =>
    cardHistories(answers, timeZone, startHour).get("a")?.days;

  it("keeps only the first answer of each recall day", () => {
    expect(
      days([
        answer("2026-12-01T15:00:00Z", false),
        answer("2026-12-01T15:10:00Z"),
        // 1 a.m. on December 2 is still December 1's recall day
        answer("2026-12-02T06:00:00Z"),
        answer("2026-12-02T15:00:00Z"),
        answer("2026-12-02T15:10:00Z", false),
      ]),
    ).toEqual([
      { day: "2026-12-01", recalled: false },
      { day: "2026-12-02", recalled: true },
    ]);
  });

  it("splits days by the learner's time zone and day start", () => {
    const answers = [
      answer("2026-12-01T15:00:00Z"),
      answer("2026-12-02T06:00:00Z"),
    ];
    expect(days(answers)).toHaveLength(1);
    expect(days(answers, TORONTO, 0)).toHaveLength(2);
    expect(days(answers, "Asia/Tokyo")).toHaveLength(2);
  });

  it("follows a clock change", () => {
    // Clocks go back on Sunday 2026-11-01, so 4 a.m. moves from 08:00 to 09:00 UTC
    expect(
      days([
        answer("2026-10-31T08:00:00Z"),
        answer("2026-11-01T08:59:00Z"),
        answer("2026-11-01T09:00:00Z"),
      ])?.map(({ day }) => day),
    ).toEqual(["2026-10-31", "2026-11-01"]);
  });

  it("keeps cards apart and takes the due time from the latest answer", () => {
    const dueAt = at("2026-12-20T12:00:00Z");
    const histories = cardHistories(
      [
        answer("2026-12-01T15:00:00Z"),
        answer("2026-12-01T15:01:00Z", false, { card: "b" }),
        answer("2026-12-01T15:10:00Z", true, { dueAt }),
      ],
      TORONTO,
      4,
    );
    expect(histories.get("a")).toEqual({
      days: [{ day: "2026-12-01", recalled: true }],
      dueAt,
    });
    expect(histories.get("b")?.days).toEqual([
      { day: "2026-12-01", recalled: false },
    ]);
  });
});
