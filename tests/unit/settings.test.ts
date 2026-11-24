import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSipUri, validateSettings } from "../../src/core/settings";

describe("validateSettings", () => {
  it("accepts the lab defaults", () => {
    const r = validateSettings(DEFAULT_SETTINGS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings).toMatchObject({ wsUri: "ws://localhost:8088", user: "1001", domain: "lab.local", dtmfMode: "RFC2833", iceServers: [] });
    expect(r.warnings).toEqual([]);
  });

  it("rejects non-WebSocket and malformed URLs", () => {
    const http = validateSettings({ ...DEFAULT_SETTINGS, wsUri: "https://sip.example.com" });
    expect(http.ok).toBe(false);
    if (!http.ok) expect(http.errors.wsUri).toMatch(/ws:\/\/ or wss:\/\//);
    const junk = validateSettings({ ...DEFAULT_SETTINGS, wsUri: "not a url" });
    expect(junk.ok).toBe(false);
  });

  it("warns about plain ws:// to a remote host", () => {
    const r = validateSettings({ ...DEFAULT_SETTINGS, wsUri: "ws://sip.example.com:8088" });
    expect(r.ok && r.warnings[0]).toMatch(/wss:\/\//);
    const secure = validateSettings({ ...DEFAULT_SETTINGS, wsUri: "wss://sip.example.com:8443/ws" });
    expect(secure.ok && secure.warnings).toEqual([]);
  });

  it("validates the SIP address", () => {
    for (const bad of ["1001@lab.local", "sip:@lab.local", "sip:1001", "sip:10 01@lab.local"]) {
      const r = validateSettings({ ...DEFAULT_SETTINGS, sipUri: bad });
      expect(r.ok, bad).toBe(false);
    }
  });

  it("parses STUN/TURN lists and rejects other schemes", () => {
    const ok = validateSettings({ ...DEFAULT_SETTINGS, iceServers: "stun:stun.example.org:3478, turns:turn.example.org:5349" });
    expect(ok.ok && ok.settings.iceServers).toEqual([{ urls: "stun:stun.example.org:3478" }, { urls: "turns:turn.example.org:5349" }]);
    const bad = validateSettings({ ...DEFAULT_SETTINGS, iceServers: "http://stun.example.org" });
    expect(bad.ok).toBe(false);
  });

  it("normalises DTMF mode and drops empty optional fields", () => {
    const r = validateSettings({ ...DEFAULT_SETTINGS, dtmfMode: "info", password: "", displayName: "  " });
    expect(r.ok && r.settings).toMatchObject({ dtmfMode: "INFO", password: undefined, displayName: undefined });
    expect(validateSettings({ ...DEFAULT_SETTINGS, dtmfMode: "inband" }).ok).toBe(false);
  });
});

describe("parseSipUri", () => {
  it("extracts user and domain, ignoring the port", () => {
    expect(parseSipUri("sip:alice@pbx.example.com:5061")).toEqual({ user: "alice", domain: "pbx.example.com" });
    expect(parseSipUri("sips:+15550100@example.org")).toEqual({ user: "+15550100", domain: "example.org" });
    expect(parseSipUri("tel:+15550100")).toBeNull();
  });
});
