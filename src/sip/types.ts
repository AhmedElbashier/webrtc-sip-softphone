/**
 * The small slice of a SIP user agent the softphone needs. JsSIP's UA/RTCSession satisfy it
 * (see jssip-adapter.ts); tests use an in-memory fake.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- event payloads differ per event name
type Listener = (...args: any[]) => void;

export interface Emitter {
  on(event: string, listener: Listener): unknown;
}

export interface SessionLike extends Emitter {
  readonly id: string;
  readonly direction: "incoming" | "outgoing";
  readonly remote_identity: { uri: { user: string | null; host: string }; display_name?: string | null };
  readonly connection?: RTCPeerConnection | null;
  answer(options?: unknown): void;
  terminate(options?: unknown): void;
  mute(options?: { audio?: boolean }): void;
  unmute(options?: { audio?: boolean }): void;
  hold(): boolean | void;
  unhold(): boolean | void;
  sendDTMF(tones: string, options?: { transportType?: string }): void;
  isEnded(): boolean;
}

export interface UALike extends Emitter {
  start(): void;
  stop(): void;
  call(target: string, options?: unknown): SessionLike;
}

export interface UAConfig {
  wsUri: string;
  sipUri: string;
  password?: string;
  displayName?: string;
}

export type UAFactory = (config: UAConfig) => UALike;
