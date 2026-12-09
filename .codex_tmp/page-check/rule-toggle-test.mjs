import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = process.cwd();
const pagePath = '/03-高保真页面/monitor/service/evaluation.html';
const httpPort = 8137;
const debugPort = 9333;
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-chrome-'));

const mime = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json'
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let filePath = path.join(root, urlPath);
    if (!filePath.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
    if (!fs.existsSync(filePath)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
});
await new Promise(r => server.listen(httpPort, '127.0.0.1', r));

const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--remote-allow-origins=*', '--window-size=1440,900',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${tempDir}`, 'about:blank'
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 100; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    target = list.find(t => t.type === 'page');
    if (target) break;
  } catch {}
  await sleep(200);
}
if (!target) throw new Error('未找到 Chrome 调试目标');

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let msgId = 0;
const pending = new Map();
const cdpErrors = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    cdpErrors.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    cdpErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    cdpErrors.push(msg.params.entry.text);
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  }
};
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalJS(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result.value;
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__alerts=[];window.__errors=[];
window.alert=function(m){window.__alerts.push(String(m));};
window.addEventListener('error',function(e){window.__errors.push(String(e.message||e.error));});
window.addEventListener('unhandledrejection',function(e){window.__errors.push(String(e.reason));});`
});
await send('Page.navigate', { url: `http://127.0.0.1:${httpPort}${pagePath}` });

let ready = false;
for (let i = 0; i < 100; i++) {
  try {
    ready = await evalJS(`document.readyState==='complete' && !!document.querySelector('#tab-params .summary-strip') && typeof indicators!=='undefined'`);
    if (ready) break;
  } catch {}
  await sleep(200);
}
if (!ready) throw new Error('页面未就绪');

const result = await evalJS(`(async()=>{
  var sleep=function(ms){return new Promise(function(r){setTimeout(r,ms)})};
  var txt=function(el){return el?el.innerText.trim():''};
  var rows=function(){return Array.prototype.slice.call(document.querySelectorAll('#tab-params tbody tr')).filter(function(tr){return !tr.classList.contains('group-row')})};
  var rowByCode=function(code){return rows().filter(function(tr){return txt(tr.children[0])===code})[0]};
  var statusOf=function(code){var r=rowByCode(code);return r?txt(r.children[5]):''};
  var summary=function(){return txt(document.querySelector('#tab-params .summary-strip'))};
  var out={};
  out.initial={
    indicatorCount:rows().length,
    codes:rows().map(function(tr){return txt(tr.children[0])}),
    ruleSwitchCount:document.querySelectorAll('#tab-params .penalty-list input[type=checkbox]').length,
    r01Status:statusOf('R01'),
    r02Status:statusOf('R02'),
    summary:summary(),
    hasP:/P1[0-5]/.test(txt(document.getElementById('tab-params'))),
    indicatorDataCount:(typeof indicators!=='undefined'?indicators.length:-1),
    headers:Array.prototype.map.call(document.querySelectorAll('#tab-params thead th'),function(th){return txt(th)}),
    dimHint:(function(){var p=document.querySelectorAll('#tab-params p');for(var k=0;k<p.length;k++){if(txt(p[k]).indexOf('扣分归属说明')>=0)return txt(p[k])}return ''})(),
    r01Dim:rowByCode('R01')?txt(rowByCode('R01').children[4]):'',
    r03Dim:rowByCode('R03')?txt(rowByCode('R03').children[4]):'',
    r08Dim:rowByCode('R08')?txt(rowByCode('R08').children[4]):''
  };
  var bar=document.querySelector('.params-save-bar');
  var barRect=bar?bar.getBoundingClientRect():null;
  out.layout={
    maintenanceGone:txt(document.getElementById('tab-params')).indexOf('指标库维护说明')<0,
    cardTitle:txt(document.querySelector('#tab-params .card h4')),
    barExists:!!bar,
    barPosition:bar?getComputedStyle(bar).position:'',
    barBottom:barRect?Math.round(barRect.bottom):0,
    viewportHeight:window.innerHeight,
    barLeft:barRect?Math.round(barRect.left):0,
    sidebarWidth:Math.round(document.getElementById('sidebar').getBoundingClientRect().width),
    buttonText:txt(bar?bar.querySelector('button'):null)
  };
  var mainEl=document.querySelector('main');
  mainEl.scrollTop=400;
  await sleep(50);
  out.layout.afterScrollBottom=Math.round(bar.getBoundingClientRect().bottom);
  var ruleTab=Array.prototype.slice.call(document.querySelectorAll('.ant-tab')).filter(function(t){return txt(t).indexOf('评估规则配置')>=0})[0];
  ruleTab.click();
  await sleep(50);
  out.layout.hiddenOnOtherTab=!bar.offsetParent||bar.getBoundingClientRect().height===0;
  var paramTab=Array.prototype.slice.call(document.querySelectorAll('.ant-tab')).filter(function(t){return txt(t).indexOf('评估参数配置')>=0})[0];
  paramTab.click();
  await sleep(50);
  var sidebarEl=document.getElementById('sidebar');
  sidebarEl.classList.add('sidebar-collapsed');
  await sleep(250);
  out.layout.collapsedLeft=Math.round(bar.getBoundingClientRect().left);
  out.layout.collapsedSidebarWidth=Math.round(sidebarEl.getBoundingClientRect().width);
  sidebarEl.classList.remove('sidebar-collapsed');
  await sleep(250);
  var r01Switches=function(){return Array.prototype.slice.call(rowByCode('R01').querySelectorAll('.penalty-list input[type=checkbox]'))};
  r01Switches()[0].click();
  await sleep(50);
  out.afterOne={r01Status:statusOf('R01'),summary:summary(),disabledCount:rowByCode('R01').querySelectorAll('.pl-item.is-disabled').length};
  var remaining=r01Switches().filter(function(cb){return cb.checked});
  while(remaining.length){remaining[0].click();await sleep(30);remaining=r01Switches().filter(function(cb){return cb.checked});}
  out.afterAllR01={r01Status:statusOf('R01'),summary:summary(),alerts:(window.__alerts||[]).slice()};
  rowByCode('R02').querySelector('button').click();
  await sleep(60);
  var modal=document.querySelector('.ant-modal');
  var dimInput=modal?modal.querySelector('#ind-dim'):null;
  out.modal={exists:!!modal,title:txt(modal?modal.querySelector('.ant-modal-header h3'):null),ruleToggleCount:modal?modal.querySelectorAll('.rule-enabled').length:0,headers:modal?Array.prototype.map.call(modal.querySelectorAll('th'),function(th){return txt(th)}):[],
    dimExists:!!dimInput,
    dimDisabled:dimInput?dimInput.disabled:false,
    dimValue:dimInput?dimInput.value:'',
    dimHint:(function(){if(!modal)return '';var p=modal.querySelectorAll('p');for(var k=0;k<p.length;k++){if(txt(p[k]).indexOf('不支持修改')>=0)return txt(p[k])}return ''})()};
  modal.querySelectorAll('.rule-enabled')[0].click();
  await sleep(20);
  var saveBtn=Array.prototype.slice.call(modal.querySelectorAll('.ant-modal-footer button')).filter(function(b){return txt(b)==='保存'})[0];
  saveBtn.click();
  await sleep(80);
  out.afterModalSave={r02Status:statusOf('R02'),summary:summary(),modalClosed:!document.querySelector('.ant-modal'),r02Switches:Array.prototype.map.call(rowByCode('R02').querySelectorAll('.penalty-list input[type=checkbox]'),function(cb){return cb.checked})};
  Array.prototype.slice.call(document.querySelectorAll('.ant-tab')).filter(function(t){return txt(t).indexOf('车辆评估报告')>=0})[0].click();
  await sleep(120);
  var viewBtn=document.querySelector('#tab-vehicle tbody tr button');
  if(viewBtn){viewBtn.click();await sleep(150);}
  var vmodal=document.querySelector('.ant-modal');
  var summaryH=null;
  if(vmodal){summaryH=Array.prototype.slice.call(vmodal.querySelectorAll('h4')).filter(function(h){return txt(h).indexOf('指标得分汇总')>=0})[0];}
  out.reportDetail={opened:!!vmodal,title:txt(vmodal?vmodal.querySelector('.ant-modal-header h3'):null),indicatorRows:summaryH&&summaryH.nextElementSibling?summaryH.nextElementSibling.querySelectorAll('tbody tr').length:0};
  if(vmodal){closeModal();await sleep(30);}
  out.pageErrors=(window.__errors||[]).slice();
  return out;
})()`);

const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); };
const init = result.initial;
const layout = result.layout;
check(init.indicatorCount === 13, '指标行数应为13，实际' + init.indicatorCount);
check(init.indicatorDataCount === 13, 'indicators 数据应为13，实际' + init.indicatorDataCount);
check(!init.hasP, '页面仍出现 P10~P15');
check(init.ruleSwitchCount === 29, '细则开关应为29，实际' + init.ruleSwitchCount);
check(init.r01Status.indexOf('启用 3/3') >= 0, 'R01 初始状态异常：' + init.r01Status);
check((init.headers || []).indexOf('扣分归属') >= 0, '表头缺少“扣分归属”：' + (init.headers || []).join('/'));
check((init.headers || []).indexOf('适用维度') < 0, '表头仍存在“适用维度”');
check(init.dimHint.indexOf('车辆+企业') >= 0 && init.dimHint.indexOf('仅企业') >= 0, '扣分归属说明缺失：' + init.dimHint);
check(init.r01Dim === '车辆+企业', 'R01 扣分归属应为车辆+企业，实际' + init.r01Dim);
check(init.r03Dim === '仅企业', 'R03 扣分归属应为仅企业，实际' + init.r03Dim);
check(init.r08Dim === '仅企业', 'R08 扣分归属应为仅企业，实际' + init.r08Dim);
check(init.summary.indexOf('启用细则 29 / 29') >= 0, '初始汇总异常：' + init.summary);
check(layout.maintenanceGone, '指标库维护说明未删除');
check(layout.cardTitle === '指标库', '首个卡片标题异常：' + layout.cardTitle);
check(layout.barExists, '底部保存栏不存在');
check(layout.barPosition === 'fixed', '保存栏未固定：' + layout.barPosition);
check(layout.buttonText === '保存配置', '保存按钮文案异常：' + layout.buttonText);
check(Math.abs(layout.barBottom - layout.viewportHeight) <= 1, '保存栏未贴底：' + layout.barBottom + '/' + layout.viewportHeight);
check(layout.barLeft === layout.sidebarWidth, '保存栏左侧未避开侧栏：' + layout.barLeft + '/' + layout.sidebarWidth);
check(Math.abs(layout.afterScrollBottom - layout.viewportHeight) <= 1, '滚动后保存栏未固定：' + layout.afterScrollBottom);
check(layout.hiddenOnOtherTab, '切换其他 Tab 后保存栏未隐藏');
check(layout.collapsedLeft === layout.collapsedSidebarWidth, '侧栏收起后保存栏未跟随：' + layout.collapsedLeft + '/' + layout.collapsedSidebarWidth);
check(result.afterOne.r01Status.indexOf('启用 2/3') >= 0, '单条停用后 R01 状态异常：' + result.afterOne.r01Status);
check(result.afterOne.disabledCount === 1, '单条停用后置灰细则数应为1，实际' + result.afterOne.disabledCount);
check(result.afterOne.summary.indexOf('启用细则 28 / 29') >= 0, '单条停用后汇总异常：' + result.afterOne.summary);
check(result.afterAllR01.r01Status.indexOf('全部停用') >= 0, 'R01 全部停用状态异常：' + result.afterAllR01.r01Status);
check(result.afterAllR01.summary.indexOf('全部停用指标 1 个') >= 0, '全部停用汇总异常：' + result.afterAllR01.summary);
check((result.afterAllR01.alerts || []).some(t => t.indexOf('全部扣分细则已停用') >= 0), 'R01 全部停用未提示');
check(result.modal.exists, 'R02 编辑弹窗未打开');
check(result.modal.ruleToggleCount === 3, 'R02 弹窗细则开关应为3，实际' + result.modal.ruleToggleCount);
check((result.modal.headers || []).indexOf('状态') >= 0, '编辑弹窗缺少状态列');
check(result.modal.dimExists && result.modal.dimDisabled, '编辑弹窗扣分归属未以只读形式展示');
check(result.modal.dimValue.indexOf('车辆+企业') >= 0, '编辑弹窗扣分归属值异常：' + result.modal.dimValue);
check(result.modal.dimHint.indexOf('不支持修改') >= 0, '编辑弹窗缺少扣分归属只读说明');
check(result.afterModalSave.r02Status.indexOf('启用 2/3') >= 0, '弹窗保存后 R02 状态异常：' + result.afterModalSave.r02Status);
check(result.afterModalSave.modalClosed, '弹窗保存后未关闭');
check(result.afterModalSave.r02Switches.join(',') === 'false,true,true', '弹窗保存后列表开关状态未同步：' + result.afterModalSave.r02Switches.join(','));
check(result.reportDetail.opened, '车辆评估报告详情未打开');
check(result.reportDetail.indicatorRows === 7, '报告指标汇总行数应为7，实际' + result.reportDetail.indicatorRows);
check((result.pageErrors || []).length === 0, '页面脚本错误：' + (result.pageErrors || []).join(' | '));

console.log(JSON.stringify({ ok: failures.length === 0, failures, result, cdpErrors }, null, 2));

ws.close();
chrome.kill();
server.close();
try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
process.exit(failures.length === 0 ? 0 : 2);