// Probe a page in an already-running Chrome via CDP (no new browser, real profile).
const PORT = process.env.CDP_PORT || 9333;
const URL_TO_OPEN = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) { console.log("NO_PAGE"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let id = 0;
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
await send("Page.enable"); await send("Runtime.enable");
await send("Page.navigate", { url: URL_TO_OPEN });
await sleep(12000);
const ev = await send("Runtime.evaluate", { expression: `JSON.stringify({url:location.href,text:(document.body.innerText||'').slice(0,700),buttons:Array.from(document.querySelectorAll('button')).map(b=>(b.innerText||'').trim().slice(0,40)).filter(Boolean).slice(0,15),turnstile:!!document.querySelector('iframe[src*="challenges.cloudflare.com"]'),inputs:Array.from(document.querySelectorAll('input')).map(i=>i.placeholder||i.type).slice(0,8)})`, returnByValue: true });
console.log(ev.result.value);
ws.close();
