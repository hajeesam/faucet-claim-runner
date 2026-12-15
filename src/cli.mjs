#!/usr/bin/env node
import fs from "node:fs";
import { runClaim, verifyOnChain } from "./runner.mjs";
import { getBalances } from "./rpc.mjs";

const [cmd, ...rest] = process.argv.slice(2);
const arg = (name, dflt) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : dflt; };
const cfgPath = arg("--config");
if (!cmd || !cfgPath) { console.error("usage: faucet-claim-runner <claim|verify|balances> --config cfg.json [--google-notified]"); process.exit(2); }
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
if (rest.includes("--google-notified")) cfg.googleNotifiedAt = Date.now();

if (cmd === "balances") {
  console.log(JSON.stringify(await getBalances(cfg.rpcUrl, cfg.address, cfg.tokens), null, 2));
} else if (cmd === "verify") {
  const before = cfg._before || (await getBalances(cfg.rpcUrl, cfg.address, cfg.tokens));
  const ok = await verifyOnChain(cfg, before);
  console.log(JSON.stringify({ verified: ok }));
  process.exit(ok ? 0 : 1);
} else if (cmd === "claim") {
  const result = await runClaim(cfg);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.class === "CLAIMED" ? 0 : result.class === "NEED_DEVICE_TAP" || result.class === "NEED_GOOGLE_NOTIFY" || result.class === "NEED_HUMAN_LOGIN" ? 3 : 1);
} else { console.error("unknown command"); process.exit(2); }
