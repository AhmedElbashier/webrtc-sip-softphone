import { describe, expect, it } from "vitest";
import { MAX_LOG, canDial, initialState, isCallLive, reduce, talkTimeMs, type PhoneEvent, type PhoneState } from "../../src/core/state";

const run = (events: PhoneEvent[], from: PhoneState = initialState) => events.reduce(reduce, from);
const registered = run([{ type: "transport/connecting", at: 1 }, { type: "transport/connected", at: 2 }, { type: "registered", at: 3 }]);

describe("registration", () => {
  it("goes connecting -> connected -> registered and allows dialling", () => {
    expect(registered.registration).toBe("registered");
    expect(canDial(registered)).toBe(true);
    expect(registered.log.map((l) => l.text)).toEqual(["Connecting to SIP server…", "WebSocket connected", "Registered"]);
  });

  it("records the failure cause", () => {
    const s = run([{ type: "transport/connecting", at: 1 }, { type: "registrationFailed", at: 2, cause: "Authentication Error" }]);
    expect(s.registration).toBe("failed");
    expect(s.registrationError).toBe("Authentication Error");
    expect(canDial(s)).toBe(false);
  });

  it("a WebSocket reconnect keeps a registered state registered", () => {
    expect(reduce(registered, { type: "transport/connected", at: 9 }).registration).toBe("registered");
    expect(reduce(registered, { type: "transport/disconnected", at: 9, reason: "network" }).registration).toBe("disconnected");
  });
});

describe("outgoing call lifecycle", () => {
  const dialing = reduce(registered, { type: "call/outgoing", at: 10, id: "c1", remote: "9196@lab.local" });

  it("dialing -> ringing -> active -> ended with talk time", () => {
    expect(dialing.call?.phase).toBe("dialing");
    expect(canDial(dialing)).toBe(false);
    const s = run(
      [
        { type: "call/progress", at: 11, id: "c1" },
        { type: "call/accepted", at: 12, id: "c1" },
        { type: "call/accepted", at: 13, id: "c1" }, // "confirmed" after "accepted": no-op
        { type: "call/ended", at: 72, id: "c1", cause: "BYE" },
      ],
      dialing,
    );
    expect(s.call).toMatchObject({ phase: "ended", answeredAt: 12, endedAt: 72, endCause: "BYE" });
    expect(talkTimeMs(s.call, 999)).toBe(60);
    expect(canDial(s)).toBe(true);
    expect(s.log.filter((l) => l.text === "Call connected")).toHaveLength(1);
  });

  it("a failed call never becomes active", () => {
    const s = run([{ type: "call/failed", at: 11, id: "c1", cause: "Busy" }, { type: "call/accepted", at: 12, id: "c1" }], dialing);
    expect(s.call).toMatchObject({ phase: "ended", endCause: "Busy" });
    expect(s.call?.answeredAt).toBeUndefined();
    expect(talkTimeMs(s.call, 100)).toBe(0);
  });

  it("ignores events for other call ids", () => {
    expect(reduce(dialing, { type: "call/accepted", at: 12, id: "other" })).toBe(dialing);
  });

  it("mute, hold and DTMF only apply to an active call", () => {
    expect(reduce(dialing, { type: "call/muted", at: 11, id: "c1", muted: true })).toBe(dialing);
    const active = reduce(dialing, { type: "call/accepted", at: 12, id: "c1" });
    const s = run(
      [
        { type: "call/muted", at: 13, id: "c1", muted: true },
        { type: "call/held", at: 14, id: "c1", held: true },
        { type: "call/dtmf", at: 15, id: "c1", tones: "1" },
        { type: "call/dtmf", at: 16, id: "c1", tones: "#" },
      ],
      active,
    );
    expect(s.call).toMatchObject({ muted: true, held: true, dtmf: "1#" });
    const ended = reduce(s, { type: "call/ended", at: 20, id: "c1", cause: "BYE" });
    expect(ended.call).toMatchObject({ muted: false, held: false });
  });
});

describe("incoming calls", () => {
  it("rings, and a second call while busy is ignored", () => {
    const s = reduce(registered, { type: "call/incoming", at: 5, id: "in1", remote: "1002@lab.local" });
    expect(s.call).toMatchObject({ direction: "incoming", phase: "incoming" });
    expect(isCallLive(s)).toBe(true);
    expect(reduce(s, { type: "call/incoming", at: 6, id: "in2", remote: "1003@lab.local" })).toBe(s);
  });

  it("cleared only removes a finished call", () => {
    const live = reduce(registered, { type: "call/incoming", at: 5, id: "in1", remote: "x" });
    expect(reduce(live, { type: "call/cleared", at: 6 })).toBe(live);
    const ended = reduce(live, { type: "call/ended", at: 7, id: "in1", cause: "Canceled" });
    expect(reduce(ended, { type: "call/cleared", at: 8 }).call).toBeNull();
  });
});

it("caps the event log", () => {
  let s = initialState;
  for (let i = 0; i < MAX_LOG + 50; i++) s = reduce(s, { type: "transport/connecting", at: i });
  expect(s.log).toHaveLength(MAX_LOG);
  expect(s.log[0]!.at).toBe(50);
});
