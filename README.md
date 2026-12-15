<div align="center">

<img src="docs/assets/hero.svg" alt="faucet-claim-runner" width="100%">

# faucet-claim-runner

**Your scheduled faucet claim keeps dying at the bot-check — 12 attempts, "Verification failed", no claim, no explanation. This runner tries real-profile browsers first, classifies exactly why each lane failed, hands off to a human tap only when that's the honest remaining path, and proves success on-chain.**

![Node >=18](https://img.shields.io/badge/node-%3E%3D18-339933)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-blue)
![Tests](https://img.shields.io/badge/tests-7%2F7-brightgreen)
![License MIT](https://img.shields.io/badge/license-MIT-green)

</div>

---

## The problem

A testnet faucet guarded by Cloudflare Turnstile + Google sign-in rejected the cloud browser on **every** automated claim for a week (5 consecutive days, up to 12 attempts a day): the widget showed "Verifying…" then reset, or "Verification failed", with no interactive puzzle offered. Login worked; the claim never sent. Meanwhile the same claim from a phone browser on a residential connection had succeeded before.

Burning more attempts in the same browser changes nothing — Turnstile's managed mode scores the browser/IP combination, and datacenter egress (cloud browser, VM proxy, VPS) scores badly. What was missing was not a bypass; it was a **lane ladder with honest classification**:

```text
$ faucet-claim-runner claim --config gauntlet-w1.json
balances before: block=165316861 TSLA=1500000000000000000
lane vm-chrome: CDP :9333
{
  "lanes": [
    { "lane": "vm-chrome", "class": "TURNSTILE_BLOCKED",
      "detail": "no token after legitimate checkbox clicks (provider rejected this browser/IP)" },
    { "lane": "phone", "class": "NEED_DEVICE_TAP" }
  ],
  "class": "NEED_DEVICE_TAP",
  "handoff": { "url": "https://faucet…/?address=0x5Edc…&step=auth", "steps": [ … ] }
}
```

Two clicks, ~85 seconds, a classified answer — instead of 12 blind attempts.

## How it works

```mermaid
flowchart TD
    A[Read on-chain balances] --> B{CDP lane:<br/>real-profile Chrome}
    B -->|token ok| C{Google notify<br/>marker fresh?}
    B -->|no token| D[TURNSTILE_BLOCKED<br/>next lane]
    C -->|no| E[NEED_GOOGLE_NOTIFY<br/>stop, warn first]
    C -->|yes| F[Sign in + Claim]
    F --> G{Balance increased<br/>on-chain?}
    G -->|yes| H[CLAIMED ✓]
    G -->|no| I[APP_ERROR<br/>no fake green]
    D --> J{More lanes?}
    J -->|device lane| K[NEED_DEVICE_TAP<br/>handoff URL + steps]
    K --> L[verify: poll balance]
```

- **CDP lanes** drive an *already-running* headed Chrome/Chromium via the DevTools protocol (Node's built-in WebSocket — zero dependencies). Real profile, real session history, legitimate checkbox click (max 2 per lane). No solvers, no token farms, no fingerprint spoofing: if the provider rejects that browser/IP, the lane is classified and the ladder moves on.
- **Google gate**: a Google sign-in is never started unless `googleNotifiedAt` is fresh (<30 min) — wire it to your advance-warning step. Without it the run stops as `NEED_GOOGLE_NOTIFY`. A password field classifies as `NEED_HUMAN_LOGIN` (one-time human sign-in; the session persists afterwards).
- **Device lane**: emits a handoff (prefilled URL `?address=…&step=auth` + tap steps). The human taps the checkbox on a residential connection — the path that actually passes managed Turnstile.
- **On-chain proof**: success is `CLAIMED` only when the watched token balance increases via JSON-RPC `balanceOf`. A clicked claim with an unchanged balance is `APP_ERROR`, never fake-green.

## Quick start

```bash
git clone https://github.com/hajeesam/faucet-claim-runner
cd faucet-claim-runner
node src/cli.mjs balances --config integrations/gauntlet/config.w1.json
node src/cli.mjs claim    --config integrations/gauntlet/config.w1.json
# after the owner was warned about the Google login:
node src/cli.mjs claim    --config integrations/gauntlet/config.w1.json --google-notified
node src/cli.mjs verify   --config integrations/gauntlet/config.w1.json
```

Exit codes: `0` claimed/verified · `3` needs a human step (`NEED_DEVICE_TAP` / `NEED_GOOGLE_NOTIFY` / `NEED_HUMAN_LOGIN`) · `1` failed · `2` usage.

## Configuration

```jsonc
{
  "faucetUrl": "https://faucet.testnet.chain.robinhood.com",
  "rpcUrl": "https://rpc.testnet.chain.robinhood.com",
  "address": "0x…",                       // recipient
  "tokens": { "TSLA": "0xC9f9…" },        // watched balances
  "watchToken": "TSLA",                   // must increase to count as claimed
  "googleEmail": "user@example.com",      // expected sign-in account
  "lanes": [
    { "type": "cdp", "name": "vm-chrome", "port": 9333, "clicks": 2 },
    { "type": "device", "name": "phone" }
  ]
}
```

CDP lanes need Chrome running with `--remote-debugging-port=<port>`; the runner opens its own tab and never touches existing tabs.

## Classification reference

| Class | Meaning | Next step |
|---|---|---|
| `CLAIMED` | Balance increased on-chain | done |
| `TURNSTILE_BLOCKED` | Provider rejected this browser/IP after legitimate clicks | next lane |
| `NO_WIDGET` | Bot-check widget never rendered | check page flow |
| `NEED_GOOGLE_NOTIFY` | Token ok, but no fresh login-warning marker | warn, set marker, rerun |
| `NEED_HUMAN_LOGIN` | Password field / unknown account | one-time human sign-in |
| `NEED_DEVICE_TAP` | Automated lanes exhausted | human taps on phone, then `verify` |
| `SITE_DOWN` | CDP/RPC unreachable | retry later |
| `APP_ERROR` | Flow broke or claim didn't move balance | inspect detail |

## Verification (live, 2026-12-15)

- Unit tests: **7/7 PASS** (mock RPC + fake CDP page: blocked→device fallthrough, Google gate, full claim, human-login, no-widget, CDP-down, no-fake-green).
- Live run against the Robinhood Chain testnet faucet (VM Chrome lane): `TURNSTILE_BLOCKED` after 2 clicks, device handoff emitted, exit 3 — matching the manually observed "Verification failed" on that lane, and the cloud browser's 5-day failure streak. The phone-browser lane is the one with a proven success (2026-11-19).

## FAQ

**Is this a CAPTCHA bypass?** No. It clicks the checkbox like a user would, at most twice per lane, and accepts the provider's verdict. Lanes that fail are classified, not circumvented. The device lane is a human tapping on their own phone.

**Why not just retry the cloud browser more?** Managed Turnstile scoring is per browser/IP reputation; retries in a rejected environment reset-loop indefinitely (observed: 12 attempts, zero tokens).

**Does it store credentials?** No. Google sign-in uses the browser's existing session or a one-time human login; the runner never sees passwords.

## License

MIT
