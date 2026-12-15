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
const findRect = `(()=>{function find(root){for(const el of root.querySelectorAll('*')){if(el.shadowRoot){const f=el.shadowRoot.querySelector('iframe'); if(f){const r=f.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};} const deep=find(el.shadowRoot); if(deep) return deep;}} const f=root.querySelector&&root.querySelector('iframe[src*="challenges.cloudflare.com"]'); if(f){const r=f.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};} return null;} return JSON.stringify(find(document));})()`;
let rect = null;
for (let i = 0; i < 8 && !rect; i++) { const s = await ev(findRect); console.log("rect try", i, s); if (s && s !== "null") rect = JSON.parse(s); else await sleep(2500); }
if (!rect) { console.log("WIDGET_NOT_FOUND"); ws.close(); process.exit(1); }
const x = rect.x + 28, y = rect.y + rect.h / 2;
console.log("clicking", x, y);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await sleep(500);
await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await sleep(120);
await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
for (let i = 0; i < 10; i++) {
  await sleep(3000);
  const st = await ev(`JSON.stringify({tokenLen:(document.querySelector('input[name="cf-turnstile-response"]')?.value||'').length,dialog:(document.querySelector('[role=dialog]')?.innerText||'').slice(0,200)})`);
  console.log("poll", i, st);
  if (JSON.parse(st).tokenLen > 0) { console.log("TOKEN_OK"); break; }
}
ws.close();
