import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = 'D:\\claude_code_coding\\智能网联汽车安全监测平台';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    const file = path.join(ROOT, urlPath.replace(/^\/+/, ''));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const results = [];
const dialogs = [];
const pageErrors = [];
const consoleErrors = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) }); }

let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  page.on('pageerror', e => pageErrors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/service/evaluation.html`, { waitUntil: 'load' });
  await page.waitForSelector('#tab-params .ant-table', { timeout: 10000 });
  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForSelector('#tab-rules .ant-table');
  await page.locator('#tab-rules button', { hasText: '编辑' }).first().click();
  await page.waitForSelector('#modal-mask .rf-model-table', { timeout: 5000 });
  await page.waitForTimeout(200);

  check('存在“同步细则启停”按钮', await page.locator('#modal-mask button', { hasText: '同步细则启停' }).count() === 1);
  check('存在“恢复默认分值”按钮', await page.locator('#modal-mask button', { hasText: '恢复默认分值' }).count() === 1);
  check('旧“从指标库模板重置”按钮已移除', await page.locator('#modal-mask button', { hasText: '从指标库模板重置' }).count() === 0);
  check('初始已启用细则 29 条', await page.locator('#modal-mask .rf-case-points').count() === 29);

  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-split-actions.png' });

  // 改分值，但不保存；再在参数页停用 R01 第一条细则
  await page.locator('.rf-group-score[data-code="G2"]').evaluate(el => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.locator('.rf-case-points[data-code="R01"][data-idx="1"]').evaluate(el => { el.value = '8'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.locator('#rf-bonus').fill('5');
  await page.locator('#rf-lv-excellent').fill('95');
  await page.evaluate(() => window.toggleRule('R01', 0, false));
  await page.waitForTimeout(150);

  // 同步细则启停：只改变可用范围
  dialogs.length = 0;
  await page.locator('#modal-mask button', { hasText: '同步细则启停' }).click();
  await page.waitForTimeout(350);
  check('同步细则启停有确认提示', dialogs.some(m => m.includes('同步可用细则范围')), dialogs.join(' || '));
  check('同步后已启用细则变为 28 条', await page.locator('#modal-mask .rf-case-points').count() === 28);
  check('同步后 R01 第一条细则不再显示', await page.locator('.rf-case-points[data-code="R01"][data-idx="0"]').count() === 0);
  check('同步后分组分值保持 40', await page.locator('.rf-group-score[data-code="G2"]').inputValue() === '40');
  check('同步后细则分值保持 8', await page.locator('.rf-case-points[data-code="R01"][data-idx="1"]').inputValue() === '8');
  check('同步后加分上限保持 5', await page.locator('#rf-bonus').inputValue() === '5');
  check('同步后等级阈值保持 95', await page.locator('#rf-lv-excellent').inputValue() === '95');

  // 恢复默认分值：只恢复分值，不改变启停范围
  dialogs.length = 0;
  await page.locator('#modal-mask button', { hasText: '恢复默认分值' }).click();
  await page.waitForTimeout(350);
  check('恢复默认分值有确认提示', dialogs.some(m => m.includes('恢复评分办法默认分值')), dialogs.join(' || '));
  check('恢复后已启用范围仍为 28 条', await page.locator('#modal-mask .rf-case-points').count() === 28);
  check('恢复后 R01 第一条细则仍不显示', await page.locator('.rf-case-points[data-code="R01"][data-idx="0"]').count() === 0);
  check('恢复后分组分值回到 35', await page.locator('.rf-group-score[data-code="G2"]').inputValue() === '35');
  check('恢复后细则分值回到 5', await page.locator('.rf-case-points[data-code="R01"][data-idx="1"]').inputValue() === '5');
  check('恢复后加分上限回到 10', await page.locator('#rf-bonus').inputValue() === '10');
  check('恢复后等级阈值回到 90', await page.locator('#rf-lv-excellent').inputValue() === '90');

  check('无 JS 运行时异常', pageErrors.length === 0, pageErrors.join(' || '));
  check('无控制台错误', consoleErrors.length === 0, consoleErrors.join(' || '));
} catch (e) {
  results.push({ name: '脚本执行', ok: false, detail: e && e.stack ? e.stack : String(e) });
} finally {
  if (browser) await browser.close();
  server.close();
}

const failed = results.filter(r => !r.ok);
console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2));
process.exit(failed.length ? 1 : 0);