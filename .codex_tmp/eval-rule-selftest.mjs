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

  // 1. 参数页不显示分值
  const paramThs = await page.$$eval('#tab-params .ant-table thead th', els => els.map(e => e.textContent.trim()));
  const paramPointCount = await page.$$eval('#tab-params .pl-points', els => els.length);
  const paramText = await page.$eval('#tab-params', el => el.innerText);
  check('参数页表头不含“默认标准分值”', !paramThs.some(t => t.includes('默认标准分值')), paramThs.join('|'));
  check('参数页无扣分/加分分值元素', paramPointCount === 0, 'pl-points=' + paramPointCount);
  check('参数页正文不含分值格式', !/[−+＋-]\s*\d+\s*分/.test(paramText), (paramText.match(/[−+＋-]\s*\d+\s*分/g) || []).join(','));
  fs.mkdirSync('.codex_tmp/page-check', { recursive: true });
  await page.screenshot({ path: '.codex_tmp/page-check/eval-params.png' });

  // 2. 打开规则页 -> 新建规则
  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForSelector('#tab-rules .ant-table');
  await page.locator('#tab-rules button', { hasText: '新建规则' }).click();
  await page.waitForSelector('#modal-mask .ant-modal', { timeout: 5000 });
  await page.waitForTimeout(200);

  check('新建规则弹窗默认全屏', await page.locator('#modal-mask .ant-modal').evaluate(el => el.classList.contains('fullscreen-mode')));
  check('全屏遮罩进入 main 区域模式', await page.locator('#modal-mask').evaluate(el => el.classList.contains('fs-mode')));
  check('合并表存在且唯一', await page.locator('#modal-mask .rf-model-table').count() === 1);
  check('分组分值输入 4 个', await page.locator('#modal-mask .rf-group-score').count() === 4);
  check('加分上限位于合并表内', await page.locator('#modal-mask .rf-model-table #rf-bonus').count() === 1);
  const casePointCount = await page.locator('#modal-mask .rf-case-points').count();
  check('已启用细则分值输入 29 个', casePointCount === 29, 'actual=' + casePointCount);
  const oldSectionText = await page.$eval('#modal-mask .ant-modal-body', el => el.innerText);
  check('不再出现独立的“计分模型/扣分细则/加分项”分区标题', !/计分模型：一级分组与指标标准分值|^扣分细则$|^加分项$/m.test(oldSectionText));
  fs.mkdirSync('.codex_tmp/page-check', { recursive: true });
  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-merged.png' });

  // 3. 修改 G2 分组分值 -> 指标标准分自动重分配
  await page.locator('.rf-group-score[data-code="G2"]').evaluate(el => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(150);
  const g2Sum = await page.evaluate(() => ['R01', 'R02', 'R03'].reduce((s, c) => s + parseFloat(document.querySelector('.rf-ind-score[data-code="' + c + '"]')?.value || 0), 0));
  const g2Label = await page.$eval('#rf-sum-G2', el => el.textContent.trim());
  const g2Weight = await page.$eval('#rf-w-G2', el => el.textContent.trim());
  check('修改分组分值后组内标准分合计=40', Math.abs(g2Sum - 40) < 0.01, 'sum=' + g2Sum);
  check('分组行实时显示合计/分值', g2Label === '40' && g2Weight === '40', g2Label + '/' + g2Weight);

  // 4. 保存校验：总分 105 应被拦截
  await page.locator('#modal-mask .ant-modal-footer .ant-btn-primary').click();
  await page.waitForTimeout(400);
  check('分组总分不等于100时保存被拦截', dialogs.some(m => m.includes('一级分组分值合计必须等于 100') && m.includes('105')), dialogs.join(' || '));

  // 5. 关闭新建弹窗，查看配置只读合并表 + 全屏
  await page.locator('#modal-mask .ant-modal-close').click();
  await page.waitForSelector('#modal-mask', { state: 'detached' });
  await page.locator('#tab-rules button', { hasText: '查看配置' }).first().click();
  await page.waitForSelector('#modal-mask .rf-model-table', { timeout: 5000 });
  await page.waitForTimeout(150);
  check('查看配置默认全屏', await page.locator('#modal-mask .ant-modal').evaluate(el => el.classList.contains('fullscreen-mode')));
  check('查看配置使用只读合并表', await page.locator('#modal-mask .rf-model-table').count() === 1);
  check('查看配置无输入控件', await page.locator('#modal-mask input').count() === 0, 'inputs=' + await page.locator('#modal-mask input').count());
  const detailText = await page.$eval('#modal-mask .ant-modal-body', el => el.innerText);
  check('查看配置展示分组/指标/细则层级', /运行合规/.test(detailText) && /G2/.test(detailText) && /R01/.test(detailText) && /驶出审批划定的运营区域/.test(detailText));
  check('查看配置展示加分项与加分上限', /加分项/.test(detailText) && /G6/.test(detailText) && /加分上限/.test(detailText));
  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-detail.png' });

  // 6. 编辑规则保存生成新版本
  await page.locator('#modal-mask .ant-modal-close').click();
  await page.waitForSelector('#modal-mask', { state: 'detached' });
  await page.locator('#tab-rules button', { hasText: '编辑' }).first().click();
  await page.waitForSelector('#modal-mask .rf-model-table', { timeout: 5000 });
  await page.waitForTimeout(150);
  check('编辑规则默认全屏', await page.locator('#modal-mask .ant-modal').evaluate(el => el.classList.contains('fullscreen-mode')));
  await page.locator('#modal-mask .ant-modal-footer .ant-btn-primary').click();
  await page.waitForTimeout(500);
  check('编辑保存生成新版本', dialogs.some(m => m.includes('评估规则已保存') && m.includes('V1.1')), dialogs.join(' || '));

  // 7. 版本历史 -> 查看快照默认全屏 + 只读合并表
  await page.waitForSelector('#modal-mask', { state: 'detached' });
  await page.locator('#tab-rules button', { hasText: '版本历史' }).first().click();
  await page.waitForSelector('#modal-mask .ant-table', { timeout: 5000 });
  await page.locator('#modal-mask button', { hasText: '查看快照' }).first().click();
  await page.waitForSelector('#modal-mask .rf-model-table', { timeout: 5000 });
  await page.waitForTimeout(150);
  check('版本快照默认全屏', await page.locator('#modal-mask .ant-modal').evaluate(el => el.classList.contains('fullscreen-mode')));
  check('版本快照使用只读合并表', await page.locator('#modal-mask .rf-model-table').count() === 1 && await page.locator('#modal-mask input').count() === 0);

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