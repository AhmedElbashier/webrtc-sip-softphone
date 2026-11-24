import { DEFAULT_SETTINGS, validateSettings, type RawSettings } from "../core/settings";
import { formatDuration } from "../core/format";
import { canDial, isCallLive, talkTimeMs, type PhoneState } from "../core/state";
import { summarizeStats, type StatLike } from "../core/stats";
import { Softphone } from "../sip/softphone";
import { createJsSipUA } from "../sip/jssip-adapter";

const STORAGE_KEY = "webrtc-sip-softphone.settings";
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const settingsForm = $<HTMLFormElement>("#settings-form");
const audio = $<HTMLAudioElement>("#remote-audio");

const phone = new Softphone({
  createUA: createJsSipUA,
  onRemoteStream: (stream) => {
    audio.srcObject = stream;
    void audio.play().catch(() => undefined);
  },
});

// ---- settings -------------------------------------------------------------
function loadSettings(): RawSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function fillForm(s: RawSettings) {
  for (const [k, v] of Object.entries(s)) {
    const el = settingsForm.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.value = v ?? "";
  }
}

function readForm(): RawSettings {
  const data = new FormData(settingsForm);
  const get = (k: string) => String(data.get(k) ?? "");
  return {
    wsUri: get("wsUri"),
    sipUri: get("sipUri"),
    displayName: get("displayName"),
    password: get("password"),
    iceServers: get("iceServers"),
    dtmfMode: get("dtmfMode"),
  };
}

// URL parameters override saved settings (handy for opening two phones side by side):
//   ?user=1002   or   ?sip=sip:1002@lab.local&ws=ws://localhost:8088
const params = new URLSearchParams(location.search);
const initial = loadSettings();
if (params.get("user")) initial.sipUri = `sip:${params.get("user")}@${initial.sipUri.split("@")[1] ?? "lab.local"}`;
if (params.get("sip")) initial.sipUri = params.get("sip")!;
if (params.get("ws")) initial.wsUri = params.get("ws")!;
fillForm(initial);

settingsForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = readForm();
  const result = validateSettings(raw);
  const errorEl = $("#settings-error");
  if (!result.ok) {
    errorEl.textContent = Object.values(result.errors).join(" · ");
    return;
  }
  errorEl.textContent = result.warnings.join(" ");
  const { password: _omit, ...persist } = raw; // never store the password
  void _omit;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(persist));
  phone.connect(result.settings);
});
$("#disconnect").addEventListener("click", () => phone.disconnect());

// ---- dialling and call controls ------------------------------------------
function dial(target: string) {
  try {
    if (phone.current.call && !isCallLive(phone.current)) phone.clear();
    phone.call(target);
  } catch (err) {
    alert((err as Error).message);
  }
}
$<HTMLFormElement>("#dial-form").addEventListener("submit", (e) => {
  e.preventDefault();
  dial($<HTMLInputElement>("#target").value);
});
document.querySelectorAll<HTMLButtonElement>("[data-dial]").forEach((b) =>
  b.addEventListener("click", () => {
    $<HTMLInputElement>("#target").value = b.dataset.dial!;
    dial(b.dataset.dial!);
  }),
);
document.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((b) =>
  b.addEventListener("click", () => phone.sendDtmf(b.dataset.key!)),
);
$("#answer").addEventListener("click", () => phone.answer());
$("#hangup").addEventListener("click", () => phone.hangup());
$("#mute").addEventListener("click", () => phone.toggleMute());
$("#hold").addEventListener("click", () => phone.toggleHold());

// ---- rendering --------------------------------------------------------------
const REG_LABEL: Record<PhoneState["registration"], string> = {
  disconnected: "Disconnected",
  connecting: "Connecting…",
  connected: "Connected (not registered)",
  registered: "Registered",
  failed: "Registration failed",
};
const PHASE_LABEL = { dialing: "Calling…", ringing: "Ringing…", incoming: "Incoming call", active: "In call", ended: "Call ended" };

function render(s: PhoneState) {
  const pill = $("#reg-status");
  pill.textContent = s.registration === "failed" && s.registrationError ? `Failed: ${s.registrationError}` : REG_LABEL[s.registration];
  pill.className = `pill pill-${s.registration}`;

  $<HTMLButtonElement>("[data-testid=call]").disabled = !canDial(s);
  document.querySelectorAll<HTMLButtonElement>("[data-dial]").forEach((b) => (b.disabled = !canDial(s)));

  const panel = $("#call-panel");
  panel.hidden = !s.call;
  if (s.call) {
    const c = s.call;
    $("#call-remote").textContent = c.remote;
    $("#call-phase").textContent = c.phase === "ended" && c.endCause ? `${PHASE_LABEL.ended} · ${c.endCause}` : PHASE_LABEL[c.phase];
    $("#call-phase").dataset.phase = c.phase;
    $("#dtmf-sent").textContent = c.dtmf ? `DTMF: ${c.dtmf}` : "";
    $<HTMLButtonElement>("#answer").hidden = c.phase !== "incoming";
    const active = c.phase === "active";
    for (const id of ["#mute", "#hold"]) $<HTMLButtonElement>(id).disabled = !active;
    document.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((b) => (b.disabled = !active));
    $<HTMLButtonElement>("#hangup").disabled = !isCallLive(s);
    $("#mute").textContent = c.muted ? "Unmute" : "Mute";
    $("#mute").classList.toggle("on", c.muted);
    $("#hold").textContent = c.held ? "Resume" : "Hold";
    $("#hold").classList.toggle("on", c.held);
  }

  const log = $("#log");
  log.replaceChildren(
    ...s.log
      .slice()
      .reverse()
      .map((e) => {
        const li = document.createElement("li");
        const t = document.createElement("time");
        t.textContent = new Date(e.at).toLocaleTimeString();
        li.append(t, e.text);
        return li;
      }),
  );
}
phone.subscribe(render);

// Timer + live WebRTC stats while a call is up.
setInterval(async () => {
  const s = phone.current;
  $("#call-timer").textContent = formatDuration(talkTimeMs(s.call, Date.now()));
  const pc = phone.peerConnection;
  if (!pc || s.call?.phase !== "active") return;
  const report = await pc.getStats();
  const st = summarizeStats(report.values() as Iterable<StatLike>);
  const rows: [string, string][] = [
    ["Codec", st.codec ?? "–"],
    ["Packets in", String(st.packetsReceived)],
    ["Loss", `${st.lossPercent}%`],
    ["Jitter", st.jitterMs !== undefined ? `${st.jitterMs} ms` : "–"],
    ["RTT", st.rttMs !== undefined ? `${st.rttMs} ms` : "–"],
    ["Sent", `${Math.round(st.bytesSent / 1024)} KB`],
  ];
  const dl = $("#stats");
  dl.dataset.packetsReceived = String(st.packetsReceived);
  dl.replaceChildren(
    ...rows.map(([k, v]) => {
      const d = document.createElement("div");
      d.innerHTML = `<dt></dt><dd></dd>`;
      d.querySelector("dt")!.textContent = k;
      d.querySelector("dd")!.textContent = v;
      return d;
    }),
  );
}, 1000);

// Auto-connect when opened with ?autoconnect (used by the e2e tests and the two-phone demo).
if (params.has("autoconnect")) settingsForm.requestSubmit();

declare global {
  interface Window {
    softphone: Softphone;
  }
}
window.softphone = phone;
