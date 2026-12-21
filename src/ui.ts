export const UI_HTML = /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ESC/POS Printer Emulator</title>
<style>
  :root { --dots: 576; --paper: 384px; --base: 13.3px; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #2b2d31; color: #ddd; display: flex; height: 100vh; }
  aside { width: 300px; background: #1e1f22; border-right: 1px solid #111; display: flex; flex-direction: column; }
  header { padding: 12px 14px; border-bottom: 1px solid #333; cursor: pointer; user-select: none; }
  header:hover { background: #26272b; }
  header h1 { font-size: 15px; margin: 0 0 6px; display: flex; justify-content: space-between; align-items: center; }
  header h1 .gear { color: #888; font-size: 13px; font-weight: 400; }
  header.open .gear { color: #ddd; }
  .badge { display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 8px; margin-left: 6px; background: #3ba55d33; color: #6fd08c; }
  .badge.warn { background: #f0b23233; color: #f0b232; }
  .badge.err { background: #ed424533; color: #f27c7e; }
  #settings { display: none; padding: 10px 14px 12px; border-bottom: 1px solid #333; background: #232428; font-size: 12px; }
  #settings.open { display: block; }
  #settings h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #888; margin: 0 0 8px; font-weight: 600; }
  .row { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; }
  .row small { display: block; color: #777; font-size: 10.5px; margin-top: 1px; }
  .switch { position: relative; width: 32px; height: 18px; flex: none; }
  .switch input { opacity: 0; width: 0; height: 0; position: absolute; }
  .switch span { position: absolute; inset: 0; background: #4e5058; border-radius: 9px; cursor: pointer; transition: background .15s; }
  .switch span::before { content: ""; position: absolute; width: 14px; height: 14px; left: 2px; top: 2px; background: #fff; border-radius: 50%; transition: transform .15s; }
  .switch input:checked + span { background: #3ba55d; }
  .switch input:checked + span::before { transform: translateX(14px); }
  .switch input:disabled + span { opacity: .4; cursor: default; }
  .seg { display: flex; border-radius: 4px; overflow: hidden; }
  .seg button { border-radius: 0; padding: 4px 8px; font-size: 11px; }
  .seg button.on { background: #5865f2; }
  header .meta { font-size: 12px; color: #999; line-height: 1.6; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #666; margin-right: 6px; }
  .dot.on { background: #3ba55d; }
  #list { flex: 1; overflow: auto; }
  .item { padding: 9px 14px; border-bottom: 1px solid #2a2a2a; cursor: pointer; font-size: 12px; }
  .item:hover { background: #2a2b30; }
  .item.active { background: #35373c; }
  .item .t { color: #999; }
  .item .p { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #ddd; margin-top: 2px; }
  footer { padding: 10px 14px; border-top: 1px solid #333; }
  button { background: #404249; color: #eee; border: 0; padding: 6px 12px; border-radius: 4px; cursor: pointer; }
  main { flex: 1; overflow: auto; display: flex; justify-content: center; padding: 30px; }
  .paper { width: calc(var(--paper) + 16px); background: #fff; color: #111; padding: 14px 8px 24px; box-shadow: 0 4px 24px #0008; align-self: flex-start;
    font-family: "Menlo", "Consolas", monospace; font-size: var(--base); line-height: 1.25; }
  .ln { white-space: pre; overflow: hidden; min-height: 1.25em; }
  .ln span { display: inline-block; }
  .b { font-weight: 700; } .u { text-decoration: underline; } .r { background: #111; color: #fff; }
  .fb { font-size: 0.75em; }
  .blk { padding: 4px 0; }
  .ph { display: inline-block; border: 1px dashed #888; padding: 6px 10px; font-size: 11px; color: #444; font-family: system-ui, sans-serif; }
  .cut { border-top: 2px dashed #bbb; margin: 12px 0; position: relative; }
  .cut::after { content: "✂ cut"; position: absolute; right: 6px; top: -9px; background: #fff; color: #999; font-size: 10px; padding: 0 4px; font-family: system-ui; }
  .pulse { color: #999; font-size: 10px; text-align: center; font-family: system-ui; }
  .warn { margin-top: 16px; padding: 8px 12px; color: #b26b00; font: 11px system-ui; border-top: 1px solid #eee; }
  .empty { color: #777; margin-top: 30vh; }
  canvas { image-rendering: pixelated; }
  footer { display: flex; gap: 8px; }
  button.on { background: #5865f2; }
  #logs { display: none; position: fixed; left: 300px; right: 0; bottom: 0; height: 38vh; background: #111214; border-top: 1px solid #000;
    overflow: auto; padding: 8px 12px; font: 11px/1.5 Menlo, Consolas, monospace; color: #b5bac1; white-space: pre-wrap; word-break: break-all; }
  #logs.open { display: block; }
</style>
</head>
<body>
<aside>
  <header id="printer" title="Printer settings">
    <h1>ESC/POS Printer Emulator <span class="gear">⚙ ▾</span></h1>
    <div class="meta" id="meta">…</div>
  </header>
  <div id="settings">
    <h2>Printer state</h2>
    <div class="row"><label for="s-connected">Connected<small>Off: unreachable, like a powered-off printer</small></label>
      <label class="switch"><input type="checkbox" id="s-connected"><span></span></label></div>
    <div class="row"><label for="s-online">Online<small>Offline also while cover open / paper empty</small></label>
      <label class="switch"><input type="checkbox" id="s-online"><span></span></label></div>
    <div class="row"><label for="s-cover">Cover open</label>
      <label class="switch"><input type="checkbox" id="s-cover"><span></span></label></div>
    <div class="row"><span>Paper</span>
      <div class="seg" id="s-paper"><button data-v="ok">OK</button><button data-v="near-end">Near end</button><button data-v="empty">Empty</button></div></div>
  </div>
  <div id="list"></div>
  <footer><button id="clear">Clear receipts</button><button id="toggle-logs">Logs</button></footer>
</aside>
<main id="main"><div class="empty">Waiting for a print job…</div></main>
<div id="logs"></div>
<script>
const DOTS = 576, PAPER_PX = 384, BASE_PX = 13.3; // 48 columns of Font A
let receipts = [], selected = null, printer = {};

function esc(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function statusBadge(s) {
  if (!s) return '';
  if (!s.connected) return '<span class="badge err">unreachable</span>';
  const problems = [];
  if (s.coverOpen) problems.push('cover open');
  if (s.paper === 'empty') problems.push('paper empty');
  if (!s.online) problems.push('offline');
  if (problems.length) return '<span class="badge err">' + problems.join(', ') + '</span>';
  if (s.paper === 'near-end') return '<span class="badge warn">paper near end</span>';
  return '<span class="badge">ready</span>';
}

function renderSettings() {
  const s = printer.state;
  if (!s) return;
  document.getElementById('s-connected').checked = s.connected;
  document.getElementById('s-online').checked = s.online;
  document.getElementById('s-cover').checked = s.coverOpen;
  for (const b of document.querySelectorAll('#s-paper button')) b.classList.toggle('on', b.dataset.v === s.paper);
}

async function updateState(patch) {
  const res = await fetch('/api/printer/state', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  if (res.ok) { printer.state = await res.json(); renderMeta(); renderSettings(); }
}

function renderMeta() {
  document.getElementById('meta').innerHTML =
    '<span class="dot ' + (printer.connections ? 'on' : '') + '"></span>' + (printer.connections ? 'connected' : 'idle') + statusBadge(printer.state) +
    '<br>Model: ' + esc(printer.model || '') + '<br>MAC: ' + esc(printer.macAddress || '') + '<br>Serial: ' + esc(printer.serialNumber || '');
}

function preview(r) {
  for (const b of r.blocks) if (b.type === 'line' && b.runs.length) return b.runs.map((x) => x.text).join('');
  return r.blocks.length + ' blocks';
}

function renderList() {
  const list = document.getElementById('list');
  list.innerHTML = '';
  for (const r of receipts) {
    const el = document.createElement('div');
    el.className = 'item' + (selected === r.id ? ' active' : '');
    el.innerHTML = '<div class="t">' + new Date(r.receivedAt).toLocaleTimeString() + ' · ' + esc(r.peer) + ' · ' + r.bytes + 'B</div><div class="p">' + esc(preview(r)) + '</div>';
    el.onclick = () => { selected = r.id; renderList(); renderReceipt(); };
    list.appendChild(el);
  }
}

function run(x) {
  const span = document.createElement('span');
  span.textContent = x.text;
  span.className = (x.bold ? 'b ' : '') + (x.underline ? 'u ' : '') + (x.reverse ? 'r ' : '') + (x.font === 'B' ? 'fb' : '');
  const charW = BASE_PX * 0.6 * (x.font === 'B' ? 0.75 : 1);
  span.style.fontSize = (x.height * (x.font === 'B' ? 0.75 : 1)) + 'em';
  span.style.letterSpacing = (charW * (x.width - x.height)) + 'px';
  span.style.lineHeight = '1.2';
  return span;
}

function image(b) {
  const c = document.createElement('canvas');
  c.width = b.width; c.height = b.height;
  c.style.width = (b.width / DOTS * PAPER_PX) + 'px';
  const ctx = c.getContext('2d'), img = ctx.createImageData(b.width, b.height);
  const bytes = Uint8Array.from(atob(b.data), (ch) => ch.charCodeAt(0)), rowBytes = b.width / 8;
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
    const on = (bytes[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1, o = (y * b.width + x) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = on ? 17 : 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function renderReceipt() {
  const main = document.getElementById('main');
  const r = receipts.find((x) => x.id === selected);
  if (!r) { main.innerHTML = '<div class="empty">Waiting for a print job…</div>'; return; }
  const paper = document.createElement('div');
  paper.className = 'paper';
  for (const b of r.blocks) {
    let el = document.createElement('div');
    if (b.type === 'line') { el.className = 'ln'; b.runs.forEach((x) => el.appendChild(run(x))); }
    else if (b.type === 'image') { el.className = 'blk'; el.appendChild(image(b)); }
    else if (b.type === 'barcode') { el.className = 'blk'; el.innerHTML = '<span class="ph">▮▯▮▮▯▮ ' + esc(b.symbology) + ': ' + esc(b.data) + '</span>'; }
    else if (b.type === 'qrcode') { el.className = 'blk'; el.innerHTML = '<span class="ph">▦ QR: ' + esc(b.data) + '</span>'; }
    else if (b.type === 'cut') { el.className = 'cut'; }
    else if (b.type === 'pulse') { el.className = 'pulse'; el.textContent = '— drawer pulse —'; }
    if (b.align) el.style.textAlign = b.align;
    paper.appendChild(el);
  }
  if (r.warnings.length) {
    const w = document.createElement('div');
    w.className = 'warn'; w.textContent = 'Parser warnings: ' + r.warnings.join('; ');
    paper.appendChild(w);
  }
  main.innerHTML = '';
  main.appendChild(paper);
}

async function load() {
  printer = await (await fetch('/api/printer')).json();
  receipts = await (await fetch('/api/receipts')).json();
  selected = receipts[0]?.id ?? null;
  renderMeta(); renderSettings(); renderList(); renderReceipt();
}

const printerEl = document.getElementById('printer'), settingsEl = document.getElementById('settings');
printerEl.onclick = () => printerEl.classList.toggle('open', settingsEl.classList.toggle('open'));
document.getElementById('s-connected').onchange = (e) => updateState({ connected: e.target.checked });
document.getElementById('s-online').onchange = (e) => updateState({ online: e.target.checked });
document.getElementById('s-cover').onchange = (e) => updateState({ coverOpen: e.target.checked });
for (const b of document.querySelectorAll('#s-paper button')) b.onclick = () => updateState({ paper: b.dataset.v });

const events = new EventSource('/api/events');
events.addEventListener('receipt', (e) => { const r = JSON.parse(e.data); receipts.unshift(r); selected = r.id; renderList(); renderReceipt(); });
events.addEventListener('connection', (e) => { printer.connections = JSON.parse(e.data).connections; renderMeta(); });
events.addEventListener('state', (e) => { printer.state = JSON.parse(e.data); renderMeta(); renderSettings(); });
events.addEventListener('cleared', () => { receipts = []; selected = null; renderList(); renderReceipt(); });
document.getElementById('clear').onclick = () => fetch('/api/receipts', { method: 'DELETE' });

const logsEl = document.getElementById('logs'), logsBtn = document.getElementById('toggle-logs');
function appendLog(line) {
  const atBottom = logsEl.scrollTop + logsEl.clientHeight >= logsEl.scrollHeight - 4;
  logsEl.textContent += line + '\\n';
  if (logsEl.textContent.length > 200000) logsEl.textContent = logsEl.textContent.slice(-150000);
  if (atBottom) logsEl.scrollTop = logsEl.scrollHeight;
}
logsBtn.onclick = async () => {
  const open = logsEl.classList.toggle('open');
  logsBtn.classList.toggle('on', open);
  if (open && !logsEl.textContent) {
    (await (await fetch('/api/logs')).json()).forEach(appendLog);
    logsEl.scrollTop = logsEl.scrollHeight;
  }
};
events.addEventListener('log', (e) => { if (logsEl.textContent) appendLog(JSON.parse(e.data)); });
load();
</script>
</body>
</html>
`;
