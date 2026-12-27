import { EMAIL_ATTACKS, HTML_ATTACKS } from "@meritory/security-testing";
import { describe, expect, it } from "vitest";
import { escapeHtml } from "./email-layout.ts";
import {
  accountDeleted,
  approveEmailChange,
  confirmNewEmail,
  emailChanged,
  emailInUse,
  existingAccount,
  finishSignUp,
  goalReminder,
  passkeyAdded,
  passkeyDeleted,
  passwordChanged,
  providerLinked,
  providerUnlinked,
  reminderLine,
  resetPassword,
  summaryLine,
  verifyEmail,
  weeklySummary,
} from "./emails.ts";

const TO = "rowan@meritory.test";
const NEXT = "rowan.new@meritory.test";
const ORIGIN = "https://meritory.test";
const LINK = `${ORIGIN}/confirm-email?token=abc`;

const notices = () => [
  passwordChanged(TO, ORIGIN),
  passwordChanged(TO, ORIGIN, "removed"),
  passwordChanged(TO, ORIGIN, "kept"),
  existingAccount(TO, ORIGIN),
  providerLinked(TO, "GitHub", ORIGIN),
  providerLinked(TO, "GitHub", ORIGIN, { password: true, passkeys: true }),
  providerLinked(TO, "GitHub", ORIGIN, { keptPasskeys: true }),
  providerUnlinked(TO, "GitHub", ORIGIN),
  passkeyAdded(TO, ORIGIN),
  passkeyDeleted(TO, ORIGIN),
  emailInUse(TO, ORIGIN),
  emailChanged(TO, NEXT),
  accountDeleted(TO, ORIGIN),
  weeklySummary(TO, { practiceDays: 4, goal: 3, marks: 38 }, ORIGIN),
  goalReminder(TO, { goal: 3, left: 2 }, ORIGIN),
];

describe("emails", () => {
  it("gives the five action emails a button with the link", () => {
    for (const [mail, button] of [
      [verifyEmail(TO, LINK), "Confirm email"],
      [finishSignUp(TO, LINK), "Choose your password"],
      [resetPassword(TO, LINK), "Choose a new password"],
      [approveEmailChange(TO, NEXT, LINK, ORIGIN), "Approve change"],
      [confirmNewEmail(TO, LINK), "Confirm new email"],
    ] as const) {
      expect(mail.text).toContain(`${button}: ${LINK}`);
      expect(mail.html).toContain(`>${button}</a>`);
      expect(mail.html).toContain(`>${LINK}</a>`);
    }
  });

  it("sends notices to our own pages, never with a token", () => {
    for (const mail of notices()) {
      expect(mail.html).not.toContain("Or paste this link");
      expect(mail.text).not.toMatch(/token=/);
      for (const url of mail.text.match(/https?:\/\/\S+/g) ?? []) {
        if (url === NEXT) continue;
        expect(url.startsWith(`${ORIGIN}/`)).toBe(true);
      }
    }
  });

  it("says what happens to passkeys only when there are some", () => {
    const text = (mail: { text: string }) => mail.text.replace(/\s+/g, " ");
    expect(text(resetPassword(TO, LINK, true))).toContain(
      "signs out your other devices and removes your passkeys.",
    );
    expect(text(passwordChanged(TO, ORIGIN, "removed"))).toContain(
      "To keep your account safe, we also removed its passkeys. You can add them again on your Account page.",
    );
    for (const mail of [
      passwordChanged(TO, ORIGIN, "kept"),
      providerLinked(TO, "GitHub", ORIGIN, { keptPasskeys: true }),
    ]) {
      expect(text(mail)).toContain("Any passkeys on your account still work.");
    }
    for (const mail of [
      resetPassword(TO, LINK),
      passwordChanged(TO, ORIGIN),
      providerLinked(TO, "GitHub", ORIGIN),
    ]) {
      expect(text(mail)).not.toContain("passkey");
    }
  });

  it("names the new address in both email change notices", () => {
    expect(approveEmailChange(TO, NEXT, LINK, ORIGIN).text).toContain(NEXT);
    expect(emailChanged(TO, NEXT).text).toContain(`is now ${NEXT}`);
  });

  it("escapes the new address, which the person typed", () => {
    for (const attack of [...HTML_ATTACKS, ...EMAIL_ATTACKS]) {
      for (const mail of [
        approveEmailChange(TO, attack, LINK, ORIGIN),
        emailChanged(TO, attack),
      ]) {
        expect(mail.html).toContain(escapeHtml(attack));
        if (attack !== escapeHtml(attack)) {
          expect(mail.html).not.toContain(attack);
        }
      }
    }
  });

  it("addresses each one to the account and says so in the footer", () => {
    for (const mail of [
      verifyEmail(TO, LINK),
      finishSignUp(TO, LINK),
      resetPassword(TO, LINK),
      approveEmailChange(TO, NEXT, LINK, ORIGIN),
      confirmNewEmail(TO, LINK),
      ...notices(),
    ]) {
      expect(mail.to).toBe(TO);
      expect(mail.text.endsWith(`Sent to ${TO} by Meritory.`)).toBe(true);
    }
  });
});

// Words that would make a missed goal sound like a loss
const LOSS_WORDS =
  /lose|losing|lost|loss|streak|break|broke|miss|fail|behind|reset|only \d|hurry|don't|!/i;

describe("practice emails", () => {
  it("sum up last week in numbers", () => {
    expect(summaryLine({ practiceDays: 4, goal: 3, marks: 38 })).toBe(
      "Last week: 4 of 3 days, 38 marks.",
    );
    expect(summaryLine({ practiceDays: 1, goal: 1, marks: 1 })).toBe(
      "Last week: 1 of 1 day, 1 mark.",
    );
    expect(summaryLine({ practiceDays: 2, goal: 5, marks: 9 })).toBe(
      "Last week: 2 of 5 days, 9 marks.",
    );
    expect(summaryLine({ practiceDays: 0, goal: 3, marks: 0 })).toBe(
      "No practice days last week.",
    );
  });

  it("remind with what's left of the goal", () => {
    expect(reminderLine({ goal: 3, left: 2 })).toBe(
      "2 more days this week to reach your goal of 3.",
    );
    expect(reminderLine({ goal: 1, left: 1 })).toBe(
      "1 more day this week to reach your goal of 1.",
    );
  });

  it("never talk about losing anything", () => {
    const mails = [];
    for (let goal = 1; goal <= 7; goal++) {
      for (let days = 0; days <= 7; days++) {
        mails.push(
          weeklySummary(
            TO,
            { practiceDays: days, goal, marks: days * 7 },
            ORIGIN,
          ),
        );
      }
      for (let left = 1; left <= goal; left++) {
        mails.push(goalReminder(TO, { goal, left }, ORIGIN));
      }
    }
    for (const mail of mails) {
      const body = mail.text.replace(`Sent to ${TO} by Meritory.`, "");
      expect(`${mail.subject} ${body}`).not.toMatch(LOSS_WORDS);
    }
  });

  it("say how to turn each one off in Account, as plain text and HTML", () => {
    const summary = weeklySummary(
      TO,
      { practiceDays: 4, goal: 3, marks: 38 },
      ORIGIN,
    );
    const reminder = goalReminder(TO, { goal: 3, left: 2 }, ORIGIN);
    for (const [mail, name] of [
      [summary, "Monday summary"],
      [reminder, "Goal reminder"],
    ] as const) {
      expect(mail.text).toContain(
        `because ${name} is on. You can turn it off in Account.`,
      );
      expect(mail.text).toContain(`Open Account: ${ORIGIN}/account`);
      expect(mail.html).toContain(`href="${ORIGIN}/account"`);
      expect(mail.html).toContain(`${name} is on.`);
    }
    expect(summary.subject).toBe("Last week in Meritory");
    expect(reminder.subject).toBe("Your practice goal this week");
  });
});
