import { getBalances, balancesIncreased } from "./rpc.mjs";
import { openFaucetTab, CdpPage, dismissCookieBanner, fillAddressAndSend, attemptVerify, clickDialogButton, dialogText, sleep } from "./cdp.mjs";

// Lane ladder for faucet claims whose bot-check rejects some browsers/IPs.
// Classes: CLAIMED, ALREADY_CLAIMED (balance moved before we acted),
// TURNSTILE_BLOCKED, NEED_GOOGLE_NOTIFY, NEED_HUMAN_LOGIN, NEED_DEVICE_TAP,
// SITE_DOWN, APP_ERROR. A lane never burns more than `clicks` verify clicks.
export async function runClaim(cfg, deps = {}) {
  const log = deps.log || ((...a) => console.log(...a));
  const fetchImpl = deps.fetchImpl || fetch;
  const before = await getBalances(cfg.rpcUrl, cfg.address, cfg.tokens, fetchImpl);
  log(`balances before: block=${before.block} ${cfg.watchToken}=${before.tokens[cfg.watchToken]}`);
  const result = { address: cfg.address, before, lanes: [] };

  for (const lane of cfg.lanes) {
    if (lane.type === "device") {
      result.lanes.push({ lane: lane.name, class: "NEED_DEVICE_TAP" });
      result.class = "NEED_DEVICE_TAP";
      result.handoff = {
        url: `${cfg.faucetUrl}?address=${cfg.address}&step=auth`,
        steps: [
          "Open the URL in the phone browser",
          "Tap the 'Verify you are human' checkbox",
          `Sign in with Google (${cfg.googleEmail}) if asked`,
          "Tap 'Claim tokens'",
        ],
        verify: "run: faucet-claim-runner verify --config <cfg> (polls on-chain balance)",
      };
      return result;
    }
    if (lane.type !== "cdp") continue;
    log(`lane ${lane.name}: CDP :${lane.port}`);
    let page;
    try {
      const tab = deps.openTab ? await deps.openTab(lane, cfg) : await openFaucetTab(lane.port, cfg.faucetUrl, fetchImpl);
      page = deps.makePage ? deps.makePage(tab) : await new CdpPage(tab.webSocketDebuggerUrl).connect();
      await sleep(deps.settleMs ?? 9000);
      await dismissCookieBanner(page).catch(() => {});
      const sent = await fillAddressAndSend(page, cfg.address);
      if (!sent.ok) { result.lanes.push({ lane: lane.name, class: "APP_ERROR", detail: sent }); continue; }
      await sleep(deps.settleMs ?? 8000);
      const verify = await attemptVerify(page, { clicks: lane.clicks ?? 2, pollMs: deps.pollMs ?? 30000 });
      if (!verify.ok) { result.lanes.push({ lane: lane.name, class: verify.class, detail: verify.detail }); continue; }
      log(`lane ${lane.name}: turnstile token ok`);
      // Google gate: never start a Google sign-in without the owner's
      // advance-warning marker (cfg.googleNotifiedAt within 30 min).
      const notified = cfg.googleNotifiedAt && Date.now() - cfg.googleNotifiedAt < 30 * 60 * 1000;
      if (!notified) {
        result.lanes.push({ lane: lane.name, class: "NEED_GOOGLE_NOTIFY" });
        result.class = "NEED_GOOGLE_NOTIFY";
        result.handoff = { note: `Send the 5-minute Google-login warning for ${cfg.googleEmail}, set googleNotifiedAt, rerun. Tab is parked at step=auth with verification done (token expires ~5 min; rerun re-verifies).` };
        return result;
      }
      const signin = await clickDialogButton(page, /sign in with google/i);
      if (signin !== "clicked") { result.lanes.push({ lane: lane.name, class: "APP_ERROR", detail: "sign-in button: " + signin }); continue; }
      await sleep(deps.settleMs ?? 8000);
      const dt = await dialogText(page);
      if (/claim tokens/i.test(dt) && !/sign in with google/i.test(dt)) {
        // already signed in (session persisted)
      } else {
        const picked = await page.ev(`(()=>{const els=Array.from(document.querySelectorAll('div,li,button')); const t=els.find(e=>(e.innerText||'').includes(${JSON.stringify(cfg.googleEmail)})); if(t){t.click(); return 'picked';} return document.querySelector('input[type=password]')?'password-field':'no-account';})()`).catch(() => "no-account");
        if (picked === "password-field" || picked === "no-account") {
          result.lanes.push({ lane: lane.name, class: "NEED_HUMAN_LOGIN", detail: picked });
          result.class = "NEED_HUMAN_LOGIN";
          result.handoff = { note: `One-time human Google sign-in needed for ${cfg.googleEmail} in lane ${lane.name}; afterwards the session persists and daily runs are automatic.` };
          return result;
        }
        await sleep(deps.settleMs ?? 8000);
      }
      const claim = await clickDialogButton(page, /claim tokens/i);
      if (claim !== "clicked") { result.lanes.push({ lane: lane.name, class: "APP_ERROR", detail: "claim button: " + claim }); continue; }
      const verified = await verifyOnChain(cfg, before, deps);
      result.lanes.push({ lane: lane.name, class: verified ? "CLAIMED" : "APP_ERROR", detail: verified ? "balance increased" : "claim clicked, balance unchanged" });
      if (verified) { result.class = "CLAIMED"; result.after = await getBalances(cfg.rpcUrl, cfg.address, cfg.tokens, fetchImpl); return result; }
    } catch (e) {
      result.lanes.push({ lane: lane.name, class: "SITE_DOWN", detail: String(e).slice(0, 160) });
    } finally {
      page?.close?.();
    }
  }
  result.class = result.lanes.at(-1)?.class || "APP_ERROR";
  return result;
}

export async function verifyOnChain(cfg, before, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const deadline = Date.now() + (deps.verifyMs ?? 180000);
  while (Date.now() < deadline) {
    const now = await getBalances(cfg.rpcUrl, cfg.address, cfg.tokens, fetchImpl);
    if (balancesIncreased(before, now, cfg.watchToken)) return true;
    await sleep(deps.verifyPollMs ?? 10000);
  }
  return false;
}
