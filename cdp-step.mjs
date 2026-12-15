const PORT = process.env.CDP_PORT || 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("faucet.testnet"));
if (!page) { console.log("NO_FAUCET_PAGE"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let id = 0;
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
const addr = process.argv[2];
console.log("fill:", await ev(`(()=>{const i=document.querySelector('input[placeholder*="Ethereum address"]')||document.querySelector('input'); if(!i) return 'no-input'; const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(i,'${addr}'); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); return i.value;})()`));
await sleep(1500);
console.log("click:", await ev(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(x=>/send tokens/i.test(x.innerText||'')); if(!b) return 'no-button'; b.click(); return 'clicked disabled='+b.disabled;})()`));
await sleep(10000);
console.log(await ev(`JSON.stringify({url:location.href,text:(document.body.innerText||'').slice(0,800),turnstile:!!document.querySelector('iframe[src*="challenges.cloudflare.com"]'),buttons:Array.from(document.querySelectorAll('button')).map(b=>(b.innerText||'').trim().slice(0,40)).filter(Boolean).slice(0,12)})`));
ws.close();
