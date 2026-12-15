// Minimal JSON-RPC reads (zero deps). balanceOf via eth_call.
export async function rpcCall(rpcUrl, method, params, fetchImpl = fetch) {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(`rpc ${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const padAddr = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
export async function tokenBalance(rpcUrl, token, addr, fetchImpl = fetch) {
  const data = "0x70a08231" + padAddr(addr);
  const out = await rpcCall(rpcUrl, "eth_call", [{ to: token, data }, "latest"], fetchImpl);
  return BigInt(out);
}
export async function getBalances(rpcUrl, addr, tokens, fetchImpl = fetch) {
  const block = Number(BigInt(await rpcCall(rpcUrl, "eth_blockNumber", [], fetchImpl)));
  const eth = BigInt(await rpcCall(rpcUrl, "eth_getBalance", [addr, "latest"], fetchImpl));
  const out = { block, eth: eth.toString(), tokens: {} };
  for (const [sym, t] of Object.entries(tokens)) {
    out.tokens[sym] = (await tokenBalance(rpcUrl, t, addr, fetchImpl)).toString();
  }
  return out;
}
export function balancesIncreased(before, after, sym) {
  return BigInt(after.tokens[sym] || "0") > BigInt(before.tokens[sym] || "0");
}
