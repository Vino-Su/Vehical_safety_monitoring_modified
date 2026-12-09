import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const root = process.cwd();
const entry = '/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/access-info/company.html';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer((req, res) => {
  let p;
  try { p = path.normalize(path.join(root, decodeURIComponent(req.url.split('?')[0]))); } catch { p = ''; }
  if (!(p === root || p.startsWith(root + path.sep))) { res.statusCode = 403; res.end(); return; }
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
  res.setHeader('Content-Type', MIME[path.extname(p).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}${entry}`;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('未找到 Chrome/Edge');
}

async function freePort() {
  const srv = net.createServer();
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  srv.close();
  return port;
}

const port = await freePort();
const profile = path.join(os.tmpdir(), `company-test-${crypto.randomBytes(4).toString('hex')}`);
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${port}`, '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });

let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await new Promise(r => setTimeout(r, 250));
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find(t => t.type === 'page');
    if (page?.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl;
  } catch {}
}
if (!wsUrl) throw new Error('CDP 未就绪');

const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let msgId = 0;
const pending = new Map();
const exceptions = [];
let loaded = false;
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id) { const p = pending.get(msg.id); if (p) { pending.delete(msg.id); p(msg); } return; }
  if (msg.method === 'Page.loadEventFired') loaded = true;
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    exceptions.push((d?.exception?.description || d?.text || '').slice(0, 500));
  }
};
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 超时`)); }, 10000);
    pending.set(id, (msg) => { clearTimeout(timer); if (msg.error) reject(new Error(`${method}: ${msg.error.message}`)); else resolve(msg); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate 异常');
  return r.result?.result?.value ?? null;
}
async function waitReady() {
  loaded = false;
  for (let i = 0; i < 50; i++) {
    await new Promise(r => setTimeout(r, 200));
    try {
      if (await evaluate(`document.readyState === 'complete' && typeof saveCompany === 'function'`)) return;
    } catch {}
  }
  throw new Error('页面未就绪');
}

await Promise.all([send('Page.enable'), send('Runtime.enable')]);
await send('Page.navigate', { url });
await waitReady();

const results = {};
results.initial = await evaluate(`(() => ({
  hasStoredData: localStorage.getItem('platform_company_data_v1') !== null,
  creditMaxLength: document.getElementById('creditCode').getAttribute('maxlength'),
  creditPlaceholder: document.getElementById('creditCode').placeholder,
  rowCount: document.querySelectorAll('#tableBody tr').length
}))()`);

results.create = await evaluate(`(() => {
  openAddModal();
  document.getElementById('companyName').value = '测试企业A';
  document.getElementById('creditCode').value = 'ABCDE12345FGHIJ67890KLMNO';
  selectType('整车厂');
  document.getElementById('contactPerson').value = '测试联系人';
  document.getElementById('contactMobile').value = '13800000000';
  uploadedLicenseFile = { name: 'test-license.pdf' };
  saveCompany();
  const stored = JSON.parse(localStorage.getItem('platform_company_data_v1'));
  const item = stored.filter(i => i.companyName === '测试企业A')[0];
  const groups = JSON.parse(localStorage.getItem('platform_company_snapshots_v1'));
  const group = groups.filter(g => g.length && g[0].data.id === item.id)[0];
  return { id: item.id, credit: item.creditCode, storedCount: stored.length,
    snapshotCount: group.length, latestSnapshotId: group[0].id, editor: group[0].editor };
})()`);

results.requiredCheck = await evaluate(`(() => {
  openAddModal();
  document.getElementById('companyName').value = '空代码企业';
  selectType('整车厂');
  document.getElementById('contactPerson').value = '张三';
  document.getElementById('contactMobile').value = '13800000001';
  uploadedLicenseFile = { name: 'x.pdf' };
  const before = companyData.length;
  saveCompany();
  const hasError = document.getElementById('creditCode').closest('.ant-form-item').classList.contains('error');
  closeAddModal();
  return { blocked: companyData.length === before, errorShown: hasError };
})()`);

await send('Page.reload', { ignoreCache: true });
await waitReady();

results.afterReload = await evaluate(`(() => {
  const item = companyData.filter(i => i.companyName === '测试企业A')[0];
  return { found: !!item, credit: item && item.creditCode, id: item && item.id, total: companyData.length };
})()`);

results.edit = await evaluate(`(() => {
  const target = companyData.filter(i => i.companyName === '测试企业A')[0];
  openEditModal(target.id);
  document.getElementById('companyName').value = '测试企业A-已编辑';
  saveCompany();
  const stored = JSON.parse(localStorage.getItem('platform_company_data_v1')).filter(i => i.id === target.id)[0];
  const groups = JSON.parse(localStorage.getItem('platform_company_snapshots_v1'));
  const group = groups.filter(g => g.length && g[0].data.id === target.id)[0];
  return { name: stored.companyName, snapshotCount: group.length, latestSnapshotId: group[0].id, latestDataName: group[0].data.companyName };
})()`);

results.delete = await evaluate(`(() => {
  window.confirm = () => true;
  const target = companyData.filter(i => i.companyName === '测试企业A-已编辑')[0];
  deleteCompany(target.id);
  const stored = JSON.parse(localStorage.getItem('platform_company_data_v1'));
  const groups = JSON.parse(localStorage.getItem('platform_company_snapshots_v1'));
  return { removed: !stored.some(i => i.id === target.id),
    snapshotRemoved: !groups.some(g => g.length && g[0].data.id === target.id),
    total: stored.length };
})()`);

results.exceptions = exceptions;
console.log(JSON.stringify(results, null, 2));

ws.close();
chrome.kill();
server.close();