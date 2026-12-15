// Tiny CDP client over Node's built-in WebSocket/fetch. Drives an
// already-running Chrome/Chromium (real profile, headed) — no new browser.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openFaucetTab(port, url, fetchImpl = fetch) {
  const nt = await (await fetchImpl(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
  if (!nt.webSocketDebuggerUrl) throw new Error("CDP new tab failed");
  return nt;
}

export class CdpPage {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    };
    await this.send("Page.enable");
    return this;
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const mid = ++this.id;
      this.pending.set(mid, { res, rej });
      this.ws.send(JSON.stringify({ id: mid, method, params }));
    });
  }
  async ev(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("evaluate failed: " + (r.exceptionDetails.text || ""));
    return r.result.value;
  }
  async click(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - 40, y: y + 20 });
    await sleep(350);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await sleep(450);
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await sleep(130);
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }
  async screenshot(path) {
    const shot = await this.send("Page.captureScreenshot", { format: "png" });
    const fs = await import("node:fs");
    fs.writeFileSync(path, Buffer.from(shot.data, "base64"));
    return path;
  }
  close() { try { this.ws.close(); } catch {} }
}

export async function dismissCookieBanner(page) {
  return page.ev(`(()=>{const b=document.querySelector('#onetrust-reject-all-handler')||Array.from(document.querySelectorAll('button')).find(x=>/reject all/i.test(x.innerText||'')); if(!b) return 'no-banner'; b.click(); return 'rejected';})()`);
}

export async function fillAddressAndSend(page, addr) {
  const filled = await page.ev(`(()=>{const i=document.querySelector('input[placeholder*="Ethereum address"]')||document.querySelector('input'); if(!i) return 'no-input'; const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(i,${JSON.stringify(addr)}); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); return i.value;})()`);
  if (filled !== addr) return { ok: false, stage: "fill", detail: filled };
  await sleep(1200);
  const clicked = await page.ev(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(x=>/send tokens/i.test(x.innerText||'')); if(!b) return 'no-button'; b.click(); return 'clicked';})()`);
  return { ok: clicked === "clicked", stage: "send", detail: clicked };
}

export async function widgetRect(page) {
  const s = await page.ev(`(()=>{const d=document.querySelector('[role=dialog]'); if(!d) return 'no-dialog'; const c=Array.from(d.querySelectorAll('div')).map(el=>{const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};}).filter(c=>c.h>=50&&c.h<=80&&c.w>200)[0]; return c?JSON.stringify(c):'no-widget';})()`);
  return s.startsWith("{") ? JSON.parse(s) : null;
}

export async function tokenLength(page) {
  return page.ev(`(document.querySelector('input[name="cf-turnstile-response"]')?.value||'').length`);
}

export async function dialogText(page) {
  return page.ev(`(document.querySelector('[role=dialog]')?.innerText||'').slice(0,400)`);
}

// One legitimate checkbox click + token poll. No solvers, no bypass:
// if the provider rejects this browser/IP, we classify and move lanes.
export async function attemptVerify(page, { clicks = 2, pollMs = 30000 } = {}) {
  for (let c = 1; c <= clicks; c++) {
    const rect = await widgetRect(page);
    if (!rect) return { ok: false, class: "NO_WIDGET", detail: "turnstile widget host not found" };
    await page.click(rect.x + 28, rect.y + rect.h / 2);
    const deadline = Date.now() + pollMs;
    while (Date.now() < deadline) {
      await sleep(2500);
      if ((await tokenLength(page)) > 0) return { ok: true, class: "TOKEN_OK", clicks: c };
    }
  }
  return { ok: false, class: "TURNSTILE_BLOCKED", detail: "no token after legitimate checkbox clicks (provider rejected this browser/IP)" };
}

export async function clickDialogButton(page, re) {
  return page.ev(`(()=>{const b=Array.from(document.querySelectorAll('[role=dialog] button')).find(x=>${re}.test(x.innerText||'')); if(!b) return 'no-button'; b.click(); return 'clicked';})()`);
}
