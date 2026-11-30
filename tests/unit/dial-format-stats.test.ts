import { describe, expect, it } from "vitest";
import { isValidDtmf, normalizeTarget } from "../../src/core/dial";
import { formatDuration } from "../../src/core/format";
import { summarizeStats } from "../../src/core/stats";

describe("normalizeTarget", () => {
  it.each([
    ["9196", "sip:9196@lab.local"],
    [" +1 (555) 010-99 ", "sip:+155501099@lab.local"],
    ["*97", "sip:*97@lab.local"],
    ["1002@other.example", "sip:1002@other.example"],
    ["sip:bob@example.org:5080", "sip:bob@example.org:5080"],
  ])("%s -> %s", (input, expected) => expect(normalizeTarget(input, "lab.local")).toBe(expected));

  it.each(["", "   ", "abc", "12;34", "sip:bob@", "bob@exa mple.org"])("rejects %j", (input) =>
    expect(() => normalizeTarget(input, "lab.local")).toThrow(),
  );
});

describe("isValidDtmf", () => {
  it("accepts RFC 4733 tones and pauses only", () => {
    expect(isValidDtmf("0123456789*#ABCD,")).toBe(true);
    expect(isValidDtmf("1a")).toBe(true);
    expect(isValidDtmf("")).toBe(false);
    expect(isValidDtmf("1E")).toBe(false);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "00:00"],
    [999, "00:00"],
    [65_000, "01:05"],
    [3_725_000, "1:02:05"],
    [-5, "00:00"],
  ])("%d ms -> %s", (ms, s) => expect(formatDuration(ms)).toBe(s));
});

describe("summarizeStats", () => {
  const report = [
    { id: "c1", type: "codec", mimeType: "audio/opus" },
    { id: "in", type: "inbound-rtp", kind: "audio", codecId: "c1", packetsReceived: 980, packetsLost: 20, bytesReceived: 52_000, jitter: 0.0042 },
    { id: "out", type: "outbound-rtp", kind: "audio", bytesSent: 61_000 },
    { id: "p0", type: "candidate-pair", state: "failed", currentRoundTripTime: 9 },
    { id: "p1", type: "candidate-pair", state: "succeeded", nominated: true, currentRoundTripTime: 0.0125 },
  ];

  it("reads codec, loss, jitter and RTT of the selected pair", () => {
    expect(summarizeStats(report)).toEqual({
      codec: "opus",
      packetsReceived: 980,
      packetsLost: 20,
      lossPercent: 2,
      bytesReceived: 52_000,
      bytesSent: 61_000,
      jitterMs: 4,
      rttMs: 13,
    });
  });

  it("prefers transport.selectedCandidatePairId over other nominated pairs", () => {
    const restarted = [
      ...report,
      { id: "p2", type: "candidate-pair", state: "succeeded", nominated: true, currentRoundTripTime: 0.0801 },
      { id: "t0", type: "transport", selectedCandidatePairId: "p2" },
    ];
    expect(summarizeStats(restarted).rttMs).toBe(80);
  });

  it("falls back to nominated pair when the transport points at a missing pair", () => {
    expect(summarizeStats([...report, { id: "t0", type: "transport", selectedCandidatePairId: "gone" }]).rttMs).toBe(13);
  });

  it("is safe on an empty report (call still connecting)", () => {
    expect(summarizeStats([])).toEqual({ codec: undefined, packetsReceived: 0, packetsLost: 0, lossPercent: 0, bytesReceived: 0, bytesSent: 0, jitterMs: undefined, rttMs: undefined });
  });
});
