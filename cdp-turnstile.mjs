const PORT = process.env.CDP_PORT || 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("faucet.testnet"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let id = 0;
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
for (let i = 0; i < 6; i++) {
  const st = await ev(`(()=>{const f=document.querySelector('iframe[src*="challenges.cloudflare.com"]'); if(!f) return 'no-iframe'; const r=f.getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height});})()`);
  console.log("try", i, st);
  if (st !== "no-iframe") {
    const r = JSON.parse(st);
    const x = r.x + 28, y = r.y + r.h / 2;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await sleep(600);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await sleep(120);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    console.log("clicked checkbox at", x, y);
    break;
  }
  await sleep(3000);
}
await sleep(12000);
console.log(await ev(`JSON.stringify({dialog:(document.querySelector('[role=dialog]')?.innerText||'').slice(0,400),token:!!document.querySelector('input[name="cf-turnstile-response"]')?.value,tokenLen:(document.querySelector('input[name="cf-turnstile-response"]')?.value||'').length})`));
ws.close();
