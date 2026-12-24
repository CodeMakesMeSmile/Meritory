import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { describe, expect, it } from "vitest";
import {
  goalReminder,
  resetPassword,
  verifyEmail,
  weeklySummary,
} from "./emails.ts";
import {
  createSmtpMailer,
  type Mail,
  readSmtpConfig,
  smtpOptions,
  unsubscribeHeaders,
} from "./mailer.ts";

const TO = "rowan@meritory.test";
const ORIGIN = "https://meritory.test";
// As long as a real one, so the header has to fold
const UNSUBSCRIBE = `${ORIGIN}/api/v1/practice-emails/unsubscribe/v1.reminder.0b6f8f1e-6d2a-4c47-9a39-2f4a1c1d5e10.${"a".repeat(43)}`;

const ses = {
  SMTP_HOST: "email-smtp.ca-central-1.amazonaws.com",
  SMTP_PORT: "587",
  SMTP_USER: "user",
  SMTP_PASSWORD: "password",
};

describe("smtpOptions", () => {
  it("talks to Mailpit without TLS or a password", () => {
    const options = smtpOptions(readSmtpConfig({}));
    expect(options).toMatchObject({
      host: "localhost",
      port: 1025,
      secure: false,
      requireTLS: false,
    });
    expect(options.auth).toBeUndefined();
    for (const host of ["127.0.0.1", "::1"]) {
      expect(smtpOptions(readSmtpConfig({ SMTP_HOST: host })).requireTLS).toBe(
        false,
      );
    }
  });

  it("refuses to send to any other server unless STARTTLS works", () => {
    expect(smtpOptions(readSmtpConfig(ses))).toMatchObject({
      secure: false,
      requireTLS: true,
      auth: { user: "user", pass: "password" },
    });
    for (const host of ["mailpit.evil.example", "localhost.evil.example"]) {
      expect(smtpOptions(readSmtpConfig({ SMTP_HOST: host })).requireTLS).toBe(
        true,
      );
    }
  });

  it("starts with TLS on port 465", () => {
    expect(
      smtpOptions(readSmtpConfig({ ...ses, SMTP_PORT: "465" })),
    ).toMatchObject({ secure: true, requireTLS: false });
  });
});

describe("unsubscribeHeaders", () => {
  it("gives the https link in brackets and the one-click line", () => {
    expect(unsubscribeHeaders(UNSUBSCRIBE)).toEqual({
      "List-Unsubscribe": `<${UNSUBSCRIBE}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("lets nothing in the link close the brackets or start a header", () => {
    const headers = unsubscribeHeaders(
      `${UNSUBSCRIBE}>, <mailto:evil@evil.example>\r\nBcc: evil@evil.example`,
    );
    const value = headers["List-Unsubscribe"] ?? "";
    expect(value.slice(1, -1)).not.toMatch(/[<>\s]/);
    expect(Object.keys(headers)).toHaveLength(2);
  });

  it("refuses anything but http and https", () => {
    for (const url of [
      "mailto:unsubscribe@meritory.test",
      "javascript:alert(1)",
      "not a link",
    ]) {
      expect(() => unsubscribeHeaders(url)).toThrow();
    }
  });
});

/** A server that takes one message and hands back exactly what was sent */
async function receive(send: (port: number) => Promise<void>) {
  let raw = "";
  const server = createServer((socket) => {
    let inData = false;
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      if (inData) {
        raw += text;
        if (!raw.endsWith("\r\n.\r\n")) return;
        inData = false;
        socket.write("250 queued\r\n");
      } else if (/^DATA/i.test(text)) {
        inData = true;
        socket.write("354 go on\r\n");
      } else if (/^QUIT/i.test(text)) {
        socket.end("221 bye\r\n");
      } else {
        socket.write("250 ok\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    await send(typeof address === "object" && address ? address.port : 0);
  } finally {
    server.close();
  }
  // Unfolded, so a header reads as one line however long its link is
  return raw.replace(/\r\n[ \t]+/g, " ").split("\r\n\r\n", 1)[0] ?? "";
}

const sentHeaders = (mail: Mail) =>
  receive((port) =>
    createSmtpMailer(
      readSmtpConfig({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port) }),
    ).send(mail, { kind: "weekly-summary", userId: "u" }),
  );

describe("createSmtpMailer", () => {
  it.each([
    [
      "the Monday summary",
      weeklySummary(
        TO,
        { practiceDays: 4, goal: 3, marks: 38 },
        ORIGIN,
        UNSUBSCRIBE,
      ),
    ],
    [
      "the goal reminder",
      goalReminder(TO, { goal: 3, left: 2 }, ORIGIN, UNSUBSCRIBE),
    ],
  ])(
    "sends %s with both one-click unsubscribe headers",
    async (_name, mail) => {
      const lines = (await sentHeaders(mail)).split("\r\n");
      expect(lines).toContain(`List-Unsubscribe: <${UNSUBSCRIBE}>`);
      expect(lines).toContain(
        "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
      );
      expect(lines.filter((line) => /^List-/i.test(line))).toHaveLength(2);
    },
  );

  it.each([
    ["a sign-in email", verifyEmail(TO, `${ORIGIN}/confirm-email?token=abc`)],
    ["a reset email", resetPassword(TO, `${ORIGIN}/reset-password?token=abc`)],
    [
      "mail queued before the link existed",
      { to: TO, subject: "Hi", text: "Hi" },
    ],
  ])("sends %s with neither header", async (_name, mail) => {
    const headers = await sentHeaders(mail);
    expect(headers).toContain("Subject: ");
    expect(headers).not.toMatch(/^List-/im);
  });

  it("stops a send that runs past its deadline and closes the connection", async () => {
    // Accepts the connection and never sends a greeting
    const server = createServer();
    const sockets: Socket[] = [];
    const closed = new Promise<void>((resolve) => {
      server.on("connection", (socket) => {
        sockets.push(socket);
        socket.on("close", () => resolve());
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const mailer = createSmtpMailer(
      readSmtpConfig({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port) }),
      200,
    );
    try {
      await expect(
        mailer.send(
          { to: "rowan@meritory.test", subject: "Hi", text: "Hi" },
          { kind: "reset-password", userId: "u" },
        ),
      ).rejects.toMatchObject({ code: "EABORT" });
      await closed;
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });
});
