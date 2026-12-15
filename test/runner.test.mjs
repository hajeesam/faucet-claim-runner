import http from "node:http";
import { runClaim } from "../src/runner.mjs";

let PASS = 0, FAIL = 0;
const check = (name, cond) => { if (cond) { PASS++; console.log("PASS", name); } else { FAIL++; console.log("FAIL", name); } };

// Mock RPC: balanceOf returns `bal` (mutable), eth_getBalance 0, block 100.
let bal = 1500000n;
const rpc = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => body += c); req.on("end", () => {
    const j = JSON.parse(body);
    let result = "0x0";
    if (j.method === "eth_blockNumber") result = "0x64";
    else if (j.method === "eth_getBalance") result = "0x0";
    else if (j.method === "eth_call") result = "0x" + bal.toString(16).padStart(64, "0");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  });
});
await new Promise((r) => rpc.listen(0, "127.0.0.1", r));
const rpcUrl = `http://127.0.0.1:${rpc.address().port}`;

const baseCfg = () => ({
  faucetUrl: "https://faucet.example.test",
  rpcUrl,
  address: "0x5Edcbfb86c8b8f5D8e3FA8e72CeCDc1E96Be8950",
  tokens: { TSLA: "0xC9f9c86933092BbbfFF3CCb4b105A4A94bf3Bd4E" },
  watchToken: "TSLA",
  googleEmail: "user@example.com",
  lanes: [{ type: "cdp", name: "fake", port: 1, clicks: 1 }],
});
const fast = { settleMs: 10, pollMs: 300, verifyMs: 800, verifyPollMs: 50, log: () => {} };

function fakePage(script) {
  return {
    async ev(expr) {
      if (expr.includes("onetrust")) return "no-banner";
      if (expr.includes("Ethereum address")) return script.fill ?? "0x5Edcbfb86c8b8f5D8e3FA8e72CeCDc1E96Be8950";
      if (expr.includes("send tokens")) return "clicked";
      if (expr.includes("getBoundingClientRect")) return script.widget ? JSON.stringify({ x: 10, y: 10, w: 300, h: 65 }) : "no-widget";
      if (expr.includes("cf-turnstile-response")) return script.token ? 120 : 0;
      if (expr.includes("[role=dialog] button")) {
        if (expr.includes("sign in with google")) return "clicked";
        if (expr.includes("claim tokens")) { if (script.onClaim) script.onClaim(); return "clicked"; }
        return "no-button";
      }
      if (expr.includes("role=dialog")) return script.dialog ?? "Step 1: Verify Step 2: Sign in Sign in with Google Claim tokens";
      if (expr.includes("password")) return script.pick ?? "picked";
      return "";
    },
    async click() {},
    close() {},
  };
}
const deps = (script) => ({ ...fast, openTab: async () => ({}), makePage: () => fakePage(script) });

// T1: turnstile blocked -> lane classified, device lane reached
let cfg = baseCfg(); cfg.lanes.push({ type: "device", name: "phone" });
let r = await runClaim(cfg, deps({ widget: true, token: false }));
check("T1 blocked lane falls to device", r.class === "NEED_DEVICE_TAP" && r.lanes[0].class === "TURNSTILE_BLOCKED" && r.handoff.url.includes("step=auth"));

// T2: token ok but no google notify marker -> NEED_GOOGLE_NOTIFY
cfg = baseCfg();
r = await runClaim(cfg, deps({ widget: true, token: true }));
check("T2 google gate stops before sign-in", r.class === "NEED_GOOGLE_NOTIFY");

// T3: token ok + notified + claim increases balance -> CLAIMED
cfg = baseCfg(); cfg.googleNotifiedAt = Date.now();
bal = 1500000n;
r = await runClaim(cfg, deps({ widget: true, token: true, onClaim: () => { bal += 5000000n; } }));
check("T3 full claim verified on-chain", r.class === "CLAIMED" && r.after.tokens.TSLA === "6500000");

// T4: password field -> NEED_HUMAN_LOGIN
cfg = baseCfg(); cfg.googleNotifiedAt = Date.now();
r = await runClaim(cfg, deps({ widget: true, token: true, pick: "password-field" }));
check("T4 password field needs human", r.class === "NEED_HUMAN_LOGIN");

// T5: no widget -> NO_WIDGET lane, final class propagates
cfg = baseCfg();
r = await runClaim(cfg, deps({ widget: false }));
check("T5 no widget classified", r.class === "NO_WIDGET");

// T6: CDP connect failure -> SITE_DOWN lane
cfg = baseCfg();
r = await runClaim(cfg, { ...fast, openTab: async () => { throw new Error("connect ECONNREFUSED"); } });
check("T6 cdp down classified", r.class === "SITE_DOWN");

// T7: claim clicked but balance unchanged -> APP_ERROR (no fake green)
cfg = baseCfg(); cfg.googleNotifiedAt = Date.now();
r = await runClaim(cfg, deps({ widget: true, token: true }));
check("T7 unchanged balance is not claimed", r.class === "APP_ERROR");

console.log(`RESULT: ${PASS} PASS, ${FAIL} FAIL`);
rpc.close();
process.exit(FAIL ? 1 : 0);
