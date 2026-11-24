import JsSIP from "jssip";
import type { UAFactory, UALike } from "./types";

/** Creates a real JsSIP user agent over SIP-over-WebSocket (RFC 7118). */
export const createJsSipUA: UAFactory = (config) => {
  const socket = new JsSIP.WebSocketInterface(config.wsUri);
  const ua = new JsSIP.UA({
    sockets: [socket],
    uri: config.sipUri,
    password: config.password,
    display_name: config.displayName,
    register: true,
    register_expires: 300,
    session_timers: false,
    user_agent: "webrtc-sip-softphone (JsSIP)",
  });
  return ua as unknown as UALike;
};
