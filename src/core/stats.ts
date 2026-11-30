/** Minimal shape of RTCStatsReport entries we read (so it can be unit-tested without a browser). */
export interface StatLike {
  id: string;
  type: string;
  kind?: string;
  mimeType?: string;
  codecId?: string;
  packetsReceived?: number;
  packetsLost?: number;
  bytesReceived?: number;
  bytesSent?: number;
  jitter?: number;
  currentRoundTripTime?: number;
  state?: string;
  nominated?: boolean;
  /** Firefox-only, non-standard. */
  selected?: boolean;
  /** On "transport" entries: the pair ICE is actually using (spec + Chromium/Safari). */
  selectedCandidatePairId?: string;
}

export interface CallStats {
  codec?: string;
  packetsReceived: number;
  packetsLost: number;
  lossPercent: number;
  bytesReceived: number;
  bytesSent: number;
  jitterMs?: number;
  rttMs?: number;
}

/** Summarises the audio leg of an RTCPeerConnection.getStats() report. */
export function summarizeStats(report: Iterable<StatLike>): CallStats {
  const all = [...report];
  const byId = new Map(all.map((s) => [s.id, s]));
  const inbound = all.find((s) => s.type === "inbound-rtp" && (s.kind ?? "audio") === "audio");
  const outbound = all.find((s) => s.type === "outbound-rtp" && (s.kind ?? "audio") === "audio");
  const pair = selectedPair(all, byId);

  const received = inbound?.packetsReceived ?? 0;
  const lost = Math.max(0, inbound?.packetsLost ?? 0);
  const codec = inbound?.codecId ? byId.get(inbound.codecId)?.mimeType?.replace(/^audio\//, "") : undefined;

  return {
    codec,
    packetsReceived: received,
    packetsLost: lost,
    lossPercent: received + lost > 0 ? Math.round((lost / (received + lost)) * 1000) / 10 : 0,
    bytesReceived: inbound?.bytesReceived ?? 0,
    bytesSent: outbound?.bytesSent ?? 0,
    jitterMs: inbound?.jitter !== undefined ? Math.round(inbound.jitter * 1000) : undefined,
    rttMs: pair?.currentRoundTripTime !== undefined ? Math.round(pair.currentRoundTripTime * 1000) : undefined,
  };
}

/**
 * The candidate pair carrying media. The spec answer is transport.selectedCandidatePairId;
 * "nominated && succeeded" alone is ambiguous because more than one pair can match
 * (e.g. after an ICE restart or a network change), so it is only the last fallback.
 */
function selectedPair(all: StatLike[], byId: Map<string, StatLike>): StatLike | undefined {
  for (const t of all) {
    if (t.type !== "transport" || !t.selectedCandidatePairId) continue;
    const pair = byId.get(t.selectedCandidatePairId);
    if (pair?.type === "candidate-pair") return pair;
  }
  return (
    all.find((s) => s.type === "candidate-pair" && s.selected) ??
    all.find((s) => s.type === "candidate-pair" && s.nominated && s.state === "succeeded")
  );
}
