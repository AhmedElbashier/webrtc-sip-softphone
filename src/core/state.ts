/**
 * Softphone state as a pure reducer: SIP/WebRTC events go in, UI state comes out.
 * Events that do not make sense in the current state are ignored instead of corrupting it
 * (e.g. a late "accepted" for a call that already ended).
 */

export type Registration = "disconnected" | "connecting" | "connected" | "registered" | "failed";
export type CallPhase = "dialing" | "ringing" | "incoming" | "active" | "ended";
export type Direction = "outgoing" | "incoming";

export interface CallInfo {
  id: string;
  direction: Direction;
  remote: string;
  phase: CallPhase;
  startedAt: number;
  answeredAt?: number;
  endedAt?: number;
  muted: boolean;
  held: boolean;
  dtmf: string;
  endCause?: string;
}

export interface LogEntry {
  at: number;
  text: string;
}

export interface PhoneState {
  registration: Registration;
  registrationError?: string;
  call: CallInfo | null;
  log: LogEntry[];
}

export type PhoneEvent =
  | { type: "transport/connecting"; at: number }
  | { type: "transport/connected"; at: number }
  | { type: "transport/disconnected"; at: number; reason?: string }
  | { type: "registered"; at: number }
  | { type: "unregistered"; at: number }
  | { type: "registrationFailed"; at: number; cause: string }
  | { type: "call/outgoing"; at: number; id: string; remote: string }
  | { type: "call/incoming"; at: number; id: string; remote: string }
  | { type: "call/progress"; at: number; id: string }
  | { type: "call/accepted"; at: number; id: string }
  | { type: "call/ended"; at: number; id: string; cause: string }
  | { type: "call/failed"; at: number; id: string; cause: string }
  | { type: "call/muted"; at: number; id: string; muted: boolean }
  | { type: "call/held"; at: number; id: string; held: boolean }
  | { type: "call/dtmf"; at: number; id: string; tones: string }
  | { type: "call/cleared"; at: number };

export const MAX_LOG = 200;

export const initialState: PhoneState = { registration: "disconnected", call: null, log: [] };

const LIVE: CallPhase[] = ["dialing", "ringing", "incoming", "active"];

export function isCallLive(state: PhoneState): boolean {
  return state.call !== null && LIVE.includes(state.call.phase);
}

export function canDial(state: PhoneState): boolean {
  return state.registration === "registered" && !isCallLive(state);
}

function log(state: PhoneState, at: number, text: string): LogEntry[] {
  const next = [...state.log, { at, text }];
  return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
}

function updateCall(state: PhoneState, id: string, fn: (c: CallInfo) => CallInfo | null): CallInfo | null | undefined {
  if (!state.call || state.call.id !== id) return undefined; // not our call: ignore
  return fn(state.call);
}

export function reduce(state: PhoneState, ev: PhoneEvent): PhoneState {
  switch (ev.type) {
    case "transport/connecting":
      return { ...state, registration: "connecting", registrationError: undefined, log: log(state, ev.at, "Connecting to SIP server…") };
    case "transport/connected":
      return {
        ...state,
        registration: state.registration === "registered" ? "registered" : "connected",
        log: log(state, ev.at, "WebSocket connected"),
      };
    case "transport/disconnected":
      return {
        ...state,
        registration: "disconnected",
        log: log(state, ev.at, `WebSocket disconnected${ev.reason ? ` (${ev.reason})` : ""}`),
      };
    case "registered":
      return { ...state, registration: "registered", registrationError: undefined, log: log(state, ev.at, "Registered") };
    case "unregistered":
      return {
        ...state,
        registration: state.registration === "disconnected" ? "disconnected" : "connected",
        log: log(state, ev.at, "Unregistered"),
      };
    case "registrationFailed":
      return { ...state, registration: "failed", registrationError: ev.cause, log: log(state, ev.at, `Registration failed: ${ev.cause}`) };

    case "call/outgoing":
    case "call/incoming": {
      if (isCallLive(state)) return state; // one call at a time
      const incoming = ev.type === "call/incoming";
      return {
        ...state,
        call: {
          id: ev.id,
          direction: incoming ? "incoming" : "outgoing",
          remote: ev.remote,
          phase: incoming ? "incoming" : "dialing",
          startedAt: ev.at,
          muted: false,
          held: false,
          dtmf: "",
        },
        log: log(state, ev.at, incoming ? `Incoming call from ${ev.remote}` : `Calling ${ev.remote}…`),
      };
    }

    case "call/progress": {
      const call = updateCall(state, ev.id, (c) => (c.phase === "dialing" ? { ...c, phase: "ringing" } : c));
      return call === undefined || call === state.call ? state : { ...state, call, log: log(state, ev.at, "Ringing") };
    }

    case "call/accepted": {
      const call = updateCall(state, ev.id, (c) =>
        c.phase === "ended" || c.phase === "active" ? c : { ...c, phase: "active", answeredAt: ev.at },
      );
      return call === undefined || call === state.call ? state : { ...state, call, log: log(state, ev.at, "Call connected") };
    }

    case "call/ended":
    case "call/failed": {
      const call = updateCall(state, ev.id, (c) =>
        c.phase === "ended" ? c : { ...c, phase: "ended", endedAt: ev.at, endCause: ev.cause, muted: false, held: false },
      );
      if (call === undefined || call === state.call) return state;
      const text = ev.type === "call/failed" ? `Call failed: ${ev.cause}` : `Call ended (${ev.cause})`;
      return { ...state, call, log: log(state, ev.at, text) };
    }

    case "call/muted": {
      const call = updateCall(state, ev.id, (c) => (c.phase === "active" ? { ...c, muted: ev.muted } : c));
      return call === undefined || call === state.call ? state : { ...state, call, log: log(state, ev.at, ev.muted ? "Microphone muted" : "Microphone unmuted") };
    }

    case "call/held": {
      const call = updateCall(state, ev.id, (c) => (c.phase === "active" ? { ...c, held: ev.held } : c));
      return call === undefined || call === state.call ? state : { ...state, call, log: log(state, ev.at, ev.held ? "Call on hold" : "Call resumed") };
    }

    case "call/dtmf": {
      const call = updateCall(state, ev.id, (c) => (c.phase === "active" ? { ...c, dtmf: (c.dtmf + ev.tones).slice(-32) } : c));
      return call === undefined || call === state.call ? state : { ...state, call, log: log(state, ev.at, `Sent DTMF ${ev.tones}`) };
    }

    case "call/cleared":
      return isCallLive(state) ? state : { ...state, call: null };
  }
}

/** Seconds since answer for an active call (0 otherwise). */
export function talkTimeMs(call: CallInfo | null, now: number): number {
  if (!call?.answeredAt) return 0;
  return (call.endedAt ?? now) - call.answeredAt;
}
