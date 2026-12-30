import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it } from "vitest";
import { validateSettings, DEFAULT_SETTINGS, type Settings } from "../../src/core/settings";
import { Softphone } from "../../src/sip/softphone";
import type { SessionLike, UAConfig, UALike } from "../../src/sip/types";

class FakeSession extends EventEmitter implements SessionLike {
  calls: string[] = [];
  ended = false;
  connection = null;
  constructor(
    readonly id: string,
    readonly direction: "incoming" | "outgoing",
    readonly remote_identity = { uri: { user: "1002", host: "lab.local" }, display_name: "Bob" as string | null },
  ) {
    super();
  }
  answer() { this.calls.push("answer"); }
  terminate(o?: unknown) { this.calls.push(`terminate${o ? ":" + JSON.stringify(o) : ""}`); this.ended = true; }
  mute() { this.calls.push("mute"); this.emit("muted"); }
  unmute() { this.calls.push("unmute"); this.emit("unmuted"); }
  hold() { this.calls.push("hold"); this.emit("hold"); }
  unhold() { this.calls.push("unhold"); this.emit("unhold"); }
  sendDTMF(t: string, o?: { transportType?: string }) { this.calls.push(`dtmf:${t}:${o?.transportType}`); }
  isEnded() { return this.ended; }
}

class FakeUA extends EventEmitter implements UALike {
  started = false;
  stopped = false;
  dialled: { target: string; options: unknown }[] = [];
  next = 0;
  last: FakeSession | null = null;
  constructor(readonly config: UAConfig) { super(); }
  start() { this.started = true; this.emit("connecting"); }
  stop() { this.stopped = true; }
  call(target: string, options?: unknown) {
    this.dialled.push({ target, options });
    const s = new FakeSession(`out-${++this.next}`, "outgoing");
    this.last = s;
    this.emit("newRTCSession", { session: s, originator: "local" });
    return s;
  }
}

const settings = (() => {
  const r = validateSettings({ ...DEFAULT_SETTINGS, iceServers: "stun:stun.example.org:3478" });
  if (!r.ok) throw new Error("bad test settings");
  return r.settings;
})();

describe("Softphone", () => {
  let ua: FakeUA;
  let phone: Softphone;
  let t: number;

  beforeEach(() => {
    t = 1000;
    phone = new Softphone({ createUA: (c) => (ua = new FakeUA(c)), now: () => ++t });
  });

  const registerPhone = (s: Settings = settings) => {
    phone.connect(s);
    ua.emit("connected");
    ua.emit("registered");
  };

  it("creates the UA from settings and tracks registration", () => {
    const seen: string[] = [];
    phone.subscribe((s) => seen.push(s.registration));
    registerPhone();
    expect(ua.config).toEqual({ wsUri: "ws://localhost:8088", sipUri: "sip:1001@lab.local", password: undefined, displayName: "Lab softphone" });
    expect(ua.started).toBe(true);
    expect(seen.at(-1)).toBe("registered");
  });

  it("refuses to dial before registration", () => {
    phone.connect(settings);
    expect(() => phone.call("9196")).toThrow(/Not registered/);
  });

  it("dials a normalised target with audio-only constraints and the configured ICE servers", () => {
    registerPhone();
    phone.call("9196");
    expect(ua.dialled[0]!.target).toBe("sip:9196@lab.local");
    expect(ua.dialled[0]!.options).toMatchObject({
      mediaConstraints: { audio: true, video: false },
      pcConfig: { iceServers: [{ urls: "stun:stun.example.org:3478" }] },
    });
    expect(phone.current.call).toMatchObject({ phase: "dialing", remote: "9196@lab.local" });
    expect(() => phone.call("9664")).toThrow(/Already in a call/);
  });

  it("maps session events to call state and sends DTMF with the configured transport", () => {
    registerPhone();
    phone.call("5000");
    const s = ua.last;
    expect(s).not.toBeNull();
    s!.emit("progress");
    expect(phone.current.call?.phase).toBe("ringing");
    s!.emit("accepted");
    expect(phone.current.call?.phase).toBe("active");

    phone.sendDtmf("1");
    expect(s!.calls).toContain("dtmf:1:RFC2833");
    expect(phone.current.call?.dtmf).toBe("1");
    expect(() => phone.sendDtmf("x")).toThrow(/Invalid DTMF/);

    phone.toggleMute();
    phone.toggleMute();
    phone.toggleHold();
    expect(s!.calls).toEqual(expect.arrayContaining(["mute", "unmute", "hold"]));
    expect(phone.current.call).toMatchObject({ muted: false, held: true });

    phone.hangup();
    expect(s!.calls).toContain("terminate");
    s!.emit("ended", { cause: "Terminated" });
    expect(phone.current.call).toMatchObject({ phase: "ended", endCause: "Terminated" });
  });

  it("answers an incoming call, and rejects a second one with 486", () => {
    registerPhone();
    const first = new FakeSession("in-1", "incoming");
    ua.emit("newRTCSession", { session: first, originator: "remote" });
    expect(phone.current.call).toMatchObject({ direction: "incoming", phase: "incoming", remote: "Bob <1002@lab.local>" });

    phone.answer();
    expect(first.calls).toContain("answer");

    const second = new FakeSession("in-2", "incoming");
    ua.emit("newRTCSession", { session: second, originator: "remote" });
    expect(second.calls).toEqual(['terminate:{"status_code":486,"reason_phrase":"Busy Here"}']);
    expect(phone.current.call?.id).toBe("in-1");
  });

  it("reports registration failures and disconnects cleanly", () => {
    phone.connect(settings);
    ua.emit("registrationFailed", { cause: "Request Timeout" });
    expect(phone.current).toMatchObject({ registration: "failed", registrationError: "Request Timeout" });
    expect(phone.current.log.at(-1)?.text).toBe("Registration failed: Request Timeout");
    const old = ua;
    phone.disconnect();
    expect(old.stopped).toBe(true);
  });

  it("ends a live call and resets registration when disconnecting even if the UA emits nothing", () => {
    registerPhone();
    phone.call("9196");
    ua.last!.emit("accepted");
    expect(phone.current.call?.phase).toBe("active");

    const old = ua;
    phone.disconnect();
    expect(old.stopped).toBe(true);
    expect(old.last!.calls).toContain("terminate");
    // FakeUA/FakeSession never emit on stop/terminate — Softphone must still clean up.
    expect(phone.current.registration).toBe("disconnected");
    expect(phone.current.call).toMatchObject({ phase: "ended", endCause: "Disconnected" });

    registerPhone();
    expect(() => phone.call("9664")).not.toThrow();
    expect(phone.current.call?.remote).toBe("9664@lab.local");
  });

  it("does not overwrite a replacement UA if a subscriber reconnects during disconnect cleanup", () => {
    registerPhone();
    phone.call("9196");
    ua.last!.emit("accepted");

    let reconnected = false;
    phone.subscribe((s) => {
      if (reconnected || s.call?.phase !== "ended") return;
      reconnected = true;
      phone.connect(settings);
      ua.emit("connected");
      ua.emit("registered");
    });

    phone.disconnect();
    expect(reconnected).toBe(true);
    expect(phone.current.registration).toBe("registered");
    expect(() => phone.call("9664")).not.toThrow();
  });
});
