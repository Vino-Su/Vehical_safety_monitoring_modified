const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.join(root, pathname);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const checks = [];
  const assert = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });

  await page.goto(`http://127.0.0.1:${port}/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/access-approve/approve.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  const counts = (await page.locator('#tabs').innerText()).replace(/\s+/g, ' ');
  assert('Tab 计数显示', /我的待办 23/.test(counts) && /全部 32/.test(counts) && /已通过 9/.test(counts) && /退回处理中 6/.test(counts), counts);

  const rows = page.locator('#mainTbody tr');
  const rowOne = (await rows.nth(0).innerText()).replace(/\s+/g, ' ');
  assert('待办首行为 RT202606001', /RT202606001/.test(rowOne) && /线下材料回传/.test(rowOne) && /已通过/.test(rowOne), rowOne);

  const newIds = [];
  const rowCount = await rows.count();
  for (let i = 0; i < rowCount; i++) newIds.push((await rows.nth(i).innerText()).split('\t')[0].trim());
  assert('待办列表包含三条线下材料待审核', ['RT202606001', 'DA202606001', 'DO202606001'].every(id => newIds.includes(id)), newIds.join(','));

  await page.locator('#mainTbody tr').nth(0).getByText('查看', { exact: true }).click();
  await page.waitForTimeout(500);
  const detail = (await page.locator('#modal-mask .ant-modal-body').innerText()).replace(/\s+/g, ' ');
  assert('详情显示流程状态/当前环节', /已通过/.test(detail) && /线下材料回传/.test(detail) && /当前处理方：第三方专业管理机构/.test(detail), detail.slice(0, 220));
  assert('详情显示盖章版声明与牌照材料', /盖章版道路测试安全性自我声明_RT202606001\.pdf/.test(detail) && /2 \/ 2 辆已登记/.test(detail) && /鄂F·T101/.test(detail) && /鄂F·T102/.test(detail), '');
  await page.evaluate(() => closeModal());
  await page.waitForTimeout(200);

  await page.locator('#mainTbody tr').nth(0).getByText('处理', { exact: true }).click();
  await page.waitForTimeout(500);
  const approveTitle = await page.locator('#modal-mask .ant-modal-title').innerText();
  const approveBody = (await page.locator('#modal-mask .ant-modal-body').innerText()).replace(/\s+/g, ' ');
  assert('处理弹窗为线下材料审核', /线下材料审核 - RT202606001/.test(approveTitle) && /第三方专业管理机构/.test(approveBody), approveTitle);

  await page.fill('#approveOpinion', '临时牌照照片清晰，材料齐全，审核通过。');
  page.once('dialog', d => d.accept());
  await page.locator('#modal-mask .approval-actions').getByText('退回', { exact: true }).click();
  await page.waitForTimeout(800);
  const rejectedRow = (await page.locator('#mainTbody tr').nth(0).innerText()).replace(/\s+/g, ' ');
  assert('退回后流程进入退回处理中', /退回处理中/.test(rejectedRow) && /线下材料回传/.test(rejectedRow), rejectedRow);

  await page.getByText('退回处理中', { exact: false }).first().click();
  await page.waitForTimeout(400);
  const returnedText = (await page.locator('#mainTbody').innerText()).replace(/\s+/g, ' ');
  assert('退回 Tab 中存在 DA202606002', /DA202606002/.test(returnedText) && /退回处理中/.test(returnedText), returnedText.slice(0, 200));

  assert('无 JS 报错', errors.length === 0, errors.join(' | '));
  console.log(JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
  server.close();
})().catch(async err => {
  console.error(err);
  server.close();
  process.exit(1);
});