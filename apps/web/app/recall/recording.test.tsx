import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VoiceState } from "@/lib/voice-recorder";

const { RecordingControls, RecordingPlayer } = await import("./recording.tsx");

const none = () => {};
const controls = (state: VoiceState) =>
  renderToStaticMarkup(
    <RecordingControls
      state={state}
      onRecord={none}
      onStop={none}
      onDelete={none}
    />,
  );

describe("RecordingControls", () => {
  it("offers Record with a visible label, and says nothing yet", () => {
    const html = controls({ status: "idle" });
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Record<\/button>/);
    expect(html).not.toContain("Delete");
    expect(html).toMatch(/<p role="status" class="sr-only"><\/p>/);
  });

  it("holds Record while the browser asks for the microphone", () => {
    const html = controls({ status: "asking" });
    // Busy, and still focusable
    expect(html).toMatch(
      /<button[^>]*aria-disabled="true"[^>]*aria-busy="true"/,
    );
    expect(html).not.toContain('disabled=""');
    expect(html).toContain("Allow the microphone in your browser to start.");
  });

  it("shows Stop, the time, and that nothing is sent while recording", () => {
    const html = controls({ status: "recording", seconds: 7 });
    expect(html).toMatch(/>Stop<\/button>/);
    expect(html).not.toMatch(/>Record<\/button>/);
    expect(html).toContain('Recording <span class="font-mono">0:07</span>');
    expect(html).toContain('<p role="status" class="sr-only">Recording</p>');
    expect(html).toContain(
      "It stops by itself at 3 minutes. Recordings stay on this device and are never sent.",
    );
    // The label changes with the state, so there's no pressed state to keep in step
    expect(html).not.toContain("aria-pressed");
  });

  it("offers Record again and Delete once there's a recording", () => {
    const html = controls({
      status: "recorded",
      url: "blob:meritory/1",
      seconds: 42,
    });
    expect(html).toMatch(/>Record again<\/button>/);
    expect(html).toMatch(/>Delete<\/button>/);
    expect(html).toContain('Recorded <span class="font-mono">0:42</span>');
    expect(html).toContain("Recorded, 42 seconds");
    expect(html).toContain(
      "You can listen once the key points show. It stays on this device and is never sent.",
    );
    // The recording itself isn't on the page until the key points show
    expect(html).not.toContain("blob:");
  });

  it("says plainly when the microphone is blocked, and keeps Record", () => {
    const html = controls({ status: "blocked" });
    expect(html).toContain('role="alert"');
    expect(html).toContain(
      "The microphone is blocked for this site, so nothing was recorded. You can still type your answer, or say it out loud.",
    );
    expect(html).toMatch(/>Record<\/button>/);
  });

  it("says when no microphone could be used", () => {
    expect(controls({ status: "no_microphone" })).toContain(
      "No microphone could be used, so nothing was recorded.",
    );
  });
});

describe("RecordingPlayer", () => {
  it("offers Play and Delete with the length, in words for a screen reader", () => {
    const html = renderToStaticMarkup(
      <RecordingPlayer url="blob:meritory/1" seconds={42} onDelete={none} />,
    );
    expect(html).toContain("Your recording");
    expect(html).toMatch(/>Play<\/button>/);
    expect(html).toMatch(/>Delete<\/button>/);
    expect(html).toContain("42 seconds long");
    expect(html).toContain('<span aria-hidden="true">0:42</span>');
    // Played from memory by script, so no address is written into the page
    expect(html).not.toContain("blob:");
    expect(html).not.toContain("<audio");
  });
});
