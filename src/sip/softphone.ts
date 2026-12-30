import type { Settings } from "../core/settings";
import { normalizeTarget, isValidDtmf } from "../core/dial";
import { canDial, initialState, isCallLive, reduce, type PhoneEvent, type PhoneState } from "../core/state";
import type { SessionLike, UAFactory, UALike } from "./types";

export interface SoftphoneOptions {
  createUA: UAFactory;
  /** Called with the remote audio stream when the call's media starts. */
  onRemoteStream?: (stream: MediaStream) => void;
  now?: () => number;
}

type Subscriber = (state: PhoneState) => void;

/**
 * Wires a SIP user agent to the pure state reducer. Owns at most one call at a time;
 * a second incoming call while busy is rejected with 486 Busy Here.
 */
export class Softphone {
  private ua: UALike | null = null;
  private session: SessionLike | null = null;
  private settings: Settings | null = null;
  private state: PhoneState = initialState;
  private readonly subscribers = new Set<Subscriber>();
  private readonly now: () => number;

  constructor(private readonly opts: SoftphoneOptions) {
    this.now = opts.now ?? Date.now;
  }

  get current(): PhoneState {
    return this.state;
  }

  subscribe(fn: Subscriber): () => void {
    this.subscribers.add(fn);
    fn(this.state);
    return () => this.subscribers.delete(fn);
  }

  private dispatch(ev: PhoneEvent): void {
    const next = reduce(this.state, ev);
    if (next === this.state) return;
    this.state = next;
    for (const fn of this.subscribers) fn(next);
  }

  connect(settings: Settings): void {
    this.disconnect();
    this.settings = settings;
    const ua = this.opts.createUA({
      wsUri: settings.wsUri,
      sipUri: settings.sipUri,
      password: settings.password,
      displayName: settings.displayName,
    });
    this.ua = ua;

    const at = () => this.now();
    ua.on("connecting", () => this.dispatch({ type: "transport/connecting", at: at() }));
    ua.on("connected", () => this.dispatch({ type: "transport/connected", at: at() }));
    ua.on("disconnected", (e?: { reason?: string }) => this.dispatch({ type: "transport/disconnected", at: at(), reason: e?.reason }));
    ua.on("registered", () => this.dispatch({ type: "registered", at: at() }));
    ua.on("unregistered", () => this.dispatch({ type: "unregistered", at: at() }));
    ua.on("registrationFailed", (e: { cause?: string }) =>
      this.dispatch({ type: "registrationFailed", at: at(), cause: e?.cause ?? "unknown" }),
    );
    ua.on("newRTCSession", (e: { session: SessionLike; originator: "local" | "remote" }) => {
      if (e.originator === "remote") this.onIncoming(e.session);
    });

    ua.start(); // emits "connecting"
  }

  disconnect(): void {
    if (!this.ua) return;
    const call = this.state.call;
    const liveCallId = call && isCallLive(this.state) ? call.id : null;
    if (this.session && !this.session.isEnded()) this.session.terminate();
    this.ua.stop();
    this.ua = null;
    this.session = null;
    // UA/session may never emit after stop (dead socket, or a stub that only
    // tracks start/stop). Ensure call + registration state cannot stay "live".
    if (liveCallId && isCallLive(this.state)) {
      this.dispatch({ type: "call/ended", at: this.now(), id: liveCallId, cause: "Disconnected" });
    }
    // A subscriber may have called connect() while reacting to the ended call.
    if (this.ua) return;
    if (this.state.registration !== "disconnected") {
      this.dispatch({ type: "transport/disconnected", at: this.now(), reason: "stopped" });
    }
  }

  call(input: string): void {
    if (!this.ua || !this.settings) throw new Error("Not connected");
    if (!canDial(this.state)) throw new Error(isCallLive(this.state) ? "Already in a call" : "Not registered yet");
    const target = normalizeTarget(input, this.settings.domain);
    const session = this.ua.call(target, {
      mediaConstraints: { audio: true, video: false },
      pcConfig: { iceServers: this.settings.iceServers, rtcpMuxPolicy: "require" },
      rtcOfferConstraints: { offerToReceiveAudio: true, offerToReceiveVideo: false },
    });
    this.track(session);
    this.dispatch({ type: "call/outgoing", at: this.now(), id: session.id, remote: target.replace(/^sips?:/, "") });
  }

  answer(): void {
    if (!this.session || this.state.call?.phase !== "incoming") return;
    this.session.answer({
      mediaConstraints: { audio: true, video: false },
      pcConfig: { iceServers: this.settings?.iceServers ?? [], rtcpMuxPolicy: "require" },
    });
  }

  hangup(): void {
    if (this.session && !this.session.isEnded()) this.session.terminate();
  }

  toggleMute(): void {
    const call = this.state.call;
    if (!this.session || call?.phase !== "active") return;
    if (call.muted) this.session.unmute({ audio: true });
    else this.session.mute({ audio: true });
  }

  toggleHold(): void {
    const call = this.state.call;
    if (!this.session || call?.phase !== "active") return;
    if (call.held) this.session.unhold();
    else this.session.hold();
  }

  sendDtmf(tones: string): void {
    const call = this.state.call;
    if (!this.session || call?.phase !== "active") return;
    if (!isValidDtmf(tones)) throw new Error(`Invalid DTMF "${tones}"`);
    this.session.sendDTMF(tones, { transportType: this.settings?.dtmfMode ?? "RFC2833" });
    this.dispatch({ type: "call/dtmf", at: this.now(), id: call.id, tones });
  }

  /** Clears an ended call from the screen. */
  clear(): void {
    this.dispatch({ type: "call/cleared", at: this.now() });
  }

  private onIncoming(session: SessionLike): void {
    if (isCallLive(this.state)) {
      session.terminate({ status_code: 486, reason_phrase: "Busy Here" });
      return;
    }
    this.track(session);
    const { uri, display_name } = session.remote_identity;
    const remote = display_name ? `${display_name} <${uri.user}@${uri.host}>` : `${uri.user}@${uri.host}`;
    this.dispatch({ type: "call/incoming", at: this.now(), id: session.id, remote });
  }

  private track(session: SessionLike): void {
    this.session = session;
    const id = session.id;
    const at = () => this.now();
    session.on("progress", () => this.dispatch({ type: "call/progress", at: at(), id }));
    session.on("accepted", () => this.dispatch({ type: "call/accepted", at: at(), id }));
    session.on("confirmed", () => this.dispatch({ type: "call/accepted", at: at(), id }));
    session.on("ended", (e: { cause?: string }) => {
      if (this.session === session) this.session = null;
      this.dispatch({ type: "call/ended", at: at(), id, cause: e?.cause ?? "Terminated" });
    });
    session.on("failed", (e: { cause?: string }) => {
      if (this.session === session) this.session = null;
      this.dispatch({ type: "call/failed", at: at(), id, cause: e?.cause ?? "Failed" });
    });
    session.on("muted", () => this.dispatch({ type: "call/muted", at: at(), id, muted: true }));
    session.on("unmuted", () => this.dispatch({ type: "call/muted", at: at(), id, muted: false }));
    session.on("hold", () => this.dispatch({ type: "call/held", at: at(), id, held: true }));
    session.on("unhold", () => this.dispatch({ type: "call/held", at: at(), id, held: false }));
    session.on("peerconnection", (e: { peerconnection: RTCPeerConnection }) => this.attachMedia(e.peerconnection));
    // Outgoing calls create the peer connection synchronously inside ua.call().
    if (session.connection) this.attachMedia(session.connection);
  }

  private attachMedia(pc: RTCPeerConnection): void {
    pc.addEventListener("track", (e: RTCTrackEvent) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      this.opts.onRemoteStream?.(stream);
    });
  }

  /** The live peer connection, for stats. */
  get peerConnection(): RTCPeerConnection | null {
    return this.session?.connection ?? null;
  }
}
