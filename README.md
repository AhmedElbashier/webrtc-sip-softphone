# webrtc-sip-softphone

[![CI](https://github.com/AhmedElbashier/webrtc-sip-softphone/actions/workflows/ci.yml/badge.svg)](https://github.com/AhmedElbashier/webrtc-sip-softphone/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6) ![JsSIP](https://img.shields.io/badge/JsSIP-3.13-informational) ![Kamailio](https://img.shields.io/badge/Kamailio-5.8-1f6feb) ![FreeSWITCH](https://img.shields.io/badge/FreeSWITCH-1.10-0a7d4f) ![License: MIT](https://img.shields.io/badge/license-MIT-green)

A browser **SIP softphone** (JsSIP, SIP over WebSocket, WebRTC audio) plus a **docker-compose lab**:
**Kamailio** as the WebSocket SIP proxy/registrar and **FreeSWITCH** hosting an echo test, a DTMF IVR
and a tone line. `docker compose up -d` + `npm run dev` gives you a working phone that registers,
places calls, answers calls from another browser tab, sends DTMF and shows live WebRTC stats.

![In a call with the IVR after pressing 1](docs/screenshots/ivr-dtmf.png)

| Echo test (9196) | Incoming call from another tab |
|---|---|
| ![Echo call](docs/screenshots/echo-call.png) | ![Incoming call](docs/screenshots/incoming-call.png) |

## What's in it

**Softphone (`src/`)** — framework-free TypeScript + Vite.
- Register over `ws://` / `wss://`, call a number or SIP URI, answer, hang up, mute, hold/resume, DTMF keypad (RFC 2833 in-media or SIP INFO).
- Live call stats from `RTCPeerConnection.getStats()`: codec, packets, loss, jitter, RTT.
- One call at a time; a second incoming call is rejected with `486 Busy Here`.
- The phone logic is a **pure reducer** (`src/core/state.ts`) driven by SIP events, and the SIP layer talks to a
  small `UALike` interface, so everything except the JsSIP adapter is unit-tested without a browser.

**Lab (`docker-compose.yml`, `lab/`)**
- **Kamailio 5.8**: SIP over WebSocket (RFC 7118) on `:8088`, in-memory registrar, NAT handling for
  WebSocket clients (`add_contact_alias` / `handle_ruri_alias`, `fix_nated_register`), record-routing, and
  routing of `9196`/`5000`/`9664` to FreeSWITCH and of other numbers to registered softphones.
- **FreeSWITCH 1.10**: a single-file config (`lab/freeswitch/freeswitch.xml`) with one SIP profile, WebRTC
  media (DTLS-SRTP, ICE, Opus) and three extensions:

| Dial | What happens |
|---|---|
| `9196` | Echo: you hear yourself (tests the full media path) |
| `5000` | IVR: text-to-speech menu (flite). **1** echo test, **2** tone, **3** goodbye + hang-up |
| `9664` | Continuous 440 Hz tone |
| `1002` (etc.) | Another softphone registered as that user (open a second tab with `?user=1002`) |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[UI<br/>src/ui] --> SP[Softphone<br/>state reducer]
        SP --> JS[JsSIP UA]
        JS -.-> PC[RTCPeerConnection<br/>Opus, DTLS-SRTP, ICE]
    end
    subgraph Lab [docker compose]
        K[Kamailio<br/>WS :8088 / UDP :5060<br/>registrar + proxy]
        F[FreeSWITCH<br/>127.0.0.1:5080<br/>echo / IVR / tone]
        K -- "SIP/UDP" --> F
    end
    JS -- "SIP over WebSocket" --> K
    PC == "SRTP media :16384-16404/udp" ==> F
    B2[Second browser tab<br/>user 1002] -- "SIP over WebSocket" --> K
    PC == "peer-to-peer media" ==> B2
```

FreeSWITCH runs in Kamailio's network namespace (`network_mode: service:kamailio`): Kamailio reaches it on
loopback, FreeSWITCH's SIP port is not exposed, and only its RTP range is published.

### Call flow: browser → IVR → DTMF

```mermaid
sequenceDiagram
    participant B as Browser (JsSIP)
    participant K as Kamailio
    participant F as FreeSWITCH
    B->>K: REGISTER (WebSocket)
    K-->>B: 200 OK (contact stored with WS alias)
    B->>K: INVITE sip:5000@lab.local + SDP offer (Opus, DTLS, ICE)
    K->>K: add_contact_alias, record_route
    K->>F: INVITE (UDP)
    F-->>K: 200 OK + SDP answer (ICE candidate EXT_RTP_IP)
    K-->>B: 200 OK
    B->>K: ACK
    K->>F: ACK (loose_route)
    B-->>F: ICE checks, DTLS handshake, SRTP audio
    F-->>B: TTS prompt "Press 1 for an echo test…"
    B-->>F: DTMF "1" (RFC 2833 telephone-event)
    F->>F: transfer ivr-1 -> echo()
    B->>K: BYE
    K->>F: BYE (handle_ruri_alias / route set)
    F-->>B: 200 OK
```

## Quickstart

Requirements: Docker with Compose, Node 20+, Chrome/Edge/Firefox, a microphone.

```bash
docker compose up -d --wait      # Kamailio + FreeSWITCH
npm install
npm run dev                      # http://localhost:5173
```

Click **Connect** (defaults: `ws://localhost:8088`, `sip:1001@lab.local`, no password), then dial **9196**.
For phone-to-phone, open `http://localhost:5173/?user=1002&autoconnect` in a second tab and call `1002`.

Calling from another device on your network: start the lab with `EXT_RTP_IP=<your LAN IP> docker compose up -d`
and serve the page over HTTPS (browsers only allow the microphone on `https://` or `localhost`).

Handy while it runs:

```bash
docker compose logs -f kamailio                                   # SIP routing log
docker compose exec freeswitch fs_cli -x "show channels"          # live calls on FreeSWITCH
```

## Tests

```bash
npm test            # 42 unit tests (Vitest)
npm run test:e2e    # 4 end-to-end calls against the running lab (Playwright + Chromium fake mic)
```

- **Unit**: settings validation, dial-string normalisation, DTMF validation, duration formatting, stats
  summarising, every state-reducer transition (including late/out-of-order events), and the `Softphone`
  class against a fake user agent (dialling options, session events, mute/hold/DTMF, busy rejection).
- **End-to-end** (real SIP and real WebRTC media through the lab):
  1. register + call `9196`, wait until remote audio packets arrive, hang up;
  2. call the IVR, press **1** on the keypad, and assert via `fs_cli` that FreeSWITCH is now running `echo` on that call;
  3. two browser contexts register as 1001/1002 and call each other through Kamailio, with hold/resume;
  4. calling an unregistered number ends with *Not Found*.

CI runs both: the unit job, then a job that starts the lab with `docker compose up --wait`, checks the Kamailio
config, and runs the Playwright suite.

**What is verified and what isn't:** all of the above was run locally against this exact compose file
(Chromium's fake microphone, so the audio checks are packet counts, not listening). It has not been tested with
Safari, real handsets, TURN, or across real NAT; the lab's media path assumes the browser and Docker host can
reach each other directly.

## Production notes (what the lab deliberately leaves out)

- **TLS**: use `wss://` (Kamailio `tls` module or a TLS-terminating proxy in front of `:8088`).
- **Auth**: the lab registrar accepts anyone. Add `auth`/`auth_db` (digest) or token auth before exposing it.
- **Media relay**: behind real NAT use TURN for browsers and/or `rtpengine` with Kamailio.
- **Lock it down**: the FreeSWITCH profile has `auth-calls=false` and is only safe because it listens on loopback.

## Project layout

```
src/core/        settings validation, dial strings, state reducer, stats, formatting (pure)
src/sip/         Softphone class, UALike interface, JsSIP adapter
src/ui/          DOM wiring and styles
tests/unit/      Vitest
tests/e2e/       Playwright against the lab
lab/kamailio/    kamailio.cfg
lab/freeswitch/  freeswitch.xml (single-file config)
```

## License

MIT © Ahmed Elbashier
