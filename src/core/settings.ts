/** Softphone settings as typed into the form, and their validated form. */
export interface RawSettings {
  wsUri: string;
  sipUri: string;
  password?: string;
  displayName?: string;
  iceServers?: string;
  dtmfMode?: string;
}

export type DtmfMode = "RFC2833" | "INFO";

export interface Settings {
  wsUri: string;
  sipUri: string;
  user: string;
  domain: string;
  password?: string;
  displayName?: string;
  iceServers: RTCIceServerLike[];
  dtmfMode: DtmfMode;
}

export interface RTCIceServerLike {
  urls: string;
}

export type SettingsResult =
  | { ok: true; settings: Settings; warnings: string[] }
  | { ok: false; errors: Partial<Record<keyof RawSettings, string>> };

export const DEFAULT_SETTINGS: RawSettings = {
  wsUri: "ws://localhost:8088",
  sipUri: "sip:1001@lab.local",
  password: "",
  displayName: "Lab softphone",
  iceServers: "",
  dtmfMode: "RFC2833",
};

const SIP_URI = /^sips?:([A-Za-z0-9._~+-]+)@([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/;

export function parseSipUri(uri: string): { user: string; domain: string } | null {
  const m = SIP_URI.exec(uri.trim());
  if (!m) return null;
  return { user: m[1]!, domain: m[2]! };
}

function isLocalHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

export function validateSettings(raw: RawSettings): SettingsResult {
  const errors: Partial<Record<keyof RawSettings, string>> = {};
  const warnings: string[] = [];

  let ws: URL | null = null;
  try {
    ws = new URL(raw.wsUri.trim());
  } catch {
    errors.wsUri = "Enter a WebSocket URL, e.g. wss://sip.example.com:8443";
  }
  if (ws && ws.protocol !== "ws:" && ws.protocol !== "wss:") {
    errors.wsUri = "SIP over WebSocket needs a ws:// or wss:// URL";
  } else if (ws && ws.protocol === "ws:" && !isLocalHost(ws.hostname)) {
    warnings.push("Unencrypted ws:// only works from http:// pages; use wss:// for anything but a local lab.");
  }

  const sip = parseSipUri(raw.sipUri);
  if (!sip) errors.sipUri = "Enter a SIP address like sip:1001@lab.local";

  const iceServers: RTCIceServerLike[] = [];
  for (const part of (raw.iceServers ?? "").split(/[\s,]+/).filter(Boolean)) {
    if (!/^(stun|stuns|turn|turns):/.test(part)) {
      errors.iceServers = `"${part}" is not a stun: or turn: URL`;
      break;
    }
    iceServers.push({ urls: part });
  }

  const dtmfMode = (raw.dtmfMode ?? "RFC2833").toUpperCase();
  if (dtmfMode !== "RFC2833" && dtmfMode !== "INFO") errors.dtmfMode = "DTMF mode must be RFC2833 or INFO";

  if (Object.keys(errors).length > 0 || !ws || !sip) return { ok: false, errors };

  return {
    ok: true,
    warnings,
    settings: {
      wsUri: ws.toString().replace(/\/$/, ""),
      sipUri: raw.sipUri.trim(),
      user: sip.user,
      domain: sip.domain,
      password: raw.password || undefined,
      displayName: raw.displayName?.trim() || undefined,
      iceServers,
      dtmfMode: dtmfMode as DtmfMode,
    },
  };
}
