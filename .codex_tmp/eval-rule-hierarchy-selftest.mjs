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
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  page.on('pageerror', e => pageErrors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/service/evaluation.html`, { waitUntil: 'load' });
  await page.waitForSelector('#tab-params .ant-table', { timeout: 10000 });
  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForSelector('#tab-rules .ant-table');
  await page.locator('#tab-rules button', { hasText: '新建规则' }).click();
  await page.waitForSelector('#modal-mask .rf-model-table', { timeout: 5000 });
  await page.waitForTimeout(250);

  check('图例与全部展开/收起入口存在', await page.locator('#modal-mask .rf-legend').count() === 1 && await page.locator('#modal-mask .rf-legend button', { hasText: '全部展开' }).count() === 1 && await page.locator('#modal-mask .rf-legend button', { hasText: '全部收起' }).count() === 1);
  check('初始分组行 5 个', await page.locator('#modal-mask .rf-group-row').count() === 5, 'actual=' + await page.locator('#modal-mask .rf-group-row').count());
  check('初始指标行 13 个', await page.locator('#modal-mask .rf-ind-row').count() === 13, 'actual=' + await page.locator('#modal-mask .rf-ind-row').count());
  check('初始细则行 29 条', await page.locator('#modal-mask .rf-rule-row').count() === 29, 'actual=' + await page.locator('#modal-mask .rf-rule-row').count());

  const groupBg = await page.locator('#modal-mask .rf-group-row[data-group="G2"] td').first().evaluate(el => getComputedStyle(el).backgroundColor);
  const groupBorder = await page.locator('#modal-mask .rf-group-row[data-group="G2"] td').first().evaluate(el => getComputedStyle(el).borderLeftWidth);
  const indBg = await page.locator('#modal-mask .rf-ind-row').first().evaluate(el => getComputedStyle(el.children[1]).backgroundColor);
  const ruleFont = await page.locator('#modal-mask .rf-rule-row').first().evaluate(el => getComputedStyle(el.children[1]).fontSize);
  check('分组行浅蓝底 + 左侧主色边', groupBg === 'rgb(240, 245, 255)' && groupBorder === '3px', groupBg + ' / ' + groupBorder);
  check('指标行白底', indBg === 'rgb(255, 255, 255)', indBg);
  check('细则行紧凑次要文字', ruleFont === '13px', ruleFont);

  const stickyPos = await page.locator('#rf-model-wrap thead th').first().evaluate(el => getComputedStyle(el).position);
  const bodyOverflow = await page.locator('#modal-mask .ant-modal-body').evaluate(el => getComputedStyle(el).overflowY);
  check('表头吸顶且弹窗主体承担滚动', stickyPos === 'sticky' && bodyOverflow === 'auto', stickyPos + ' / ' + bodyOverflow);

  const g2Tag = page.locator('#rf-balance-G2');
  const totalTag = page.locator('#rf-group-total-status');
  check('分组配平标签初始为已配平', (await g2Tag.textContent()).trim() === '已配平' && (await g2Tag.getAttribute('class')).includes('ok'));
  check('一级分组总分初始为已配平', (await totalTag.textContent()).trim() === '已配平');

  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-hierarchy.png' });

  // 滚动后表头实际吸顶
  await page.locator('#modal-mask .ant-modal-body').evaluate(el => { el.scrollTop = 700; });
  await page.waitForTimeout(150);
  const stickyRect = await page.evaluate(() => {
    const body = document.querySelector('#modal-mask .ant-modal-body');
    const th = document.querySelector('#rf-model-wrap thead th');
    return { bodyTop: body.getBoundingClientRect().top, thTop: th.getBoundingClientRect().top, scrollTop: body.scrollTop };
  });
  check('滚动后表头实际吸顶', stickyRect.thTop >= stickyRect.bodyTop - 1 && stickyRect.thTop <= stickyRect.bodyTop + 40, JSON.stringify(stickyRect));
  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-sticky.png' });
  await page.locator('#modal-mask .ant-modal-body').evaluate(el => { el.scrollTop = 0; });
  await page.waitForTimeout(100);

  // 收起 G2
  await page.locator('#modal-mask .rf-group-row[data-group="G2"] .rf-collapse-btn').click();
  await page.waitForTimeout(150);
  const g2Meta = (await page.locator('#modal-mask .rf-group-row[data-group="G2"] td').nth(1).innerText()).replace(/\s+/g, ' ').trim();
  check('收起后 G2 显示指标与可用细则统计', g2Meta.includes('3 个指标') && g2Meta.includes('8 条可用细则'), g2Meta);
  check('收起后指标行变为 10 个', await page.locator('#modal-mask .rf-ind-row').count() === 10, 'actual=' + await page.locator('#modal-mask .rf-ind-row').count());
  check('收起后细则行变为 21 条', await page.locator('#modal-mask .rf-rule-row').count() === 21, 'actual=' + await page.locator('#modal-mask .rf-rule-row').count());
  check('收起后分组分值仍可编辑且保持 35', await page.locator('.rf-group-score[data-code="G2"]').inputValue() === '35');
  await page.screenshot({ path: '.codex_tmp/page-check/eval-rule-collapsed.png' });

  // 展开 G2
  await page.locator('#modal-mask .rf-group-row[data-group="G2"] .rf-collapse-btn').click();
  await page.waitForTimeout(150);
  check('展开后指标行恢复 13 个', await page.locator('#modal-mask .rf-ind-row').count() === 13);
  check('展开后细则行恢复 29 条', await page.locator('#modal-mask .rf-rule-row').count() === 29);

  // 全部收起 / 全部展开
  await page.locator('#modal-mask .rf-legend button', { hasText: '全部收起' }).click();
  await page.waitForTimeout(150);
  check('全部收起后仅保留 5 个分组行', await page.locator('#modal-mask .rf-group-row').count() === 5 && await page.locator('#modal-mask .rf-ind-row').count() === 0 && await page.locator('#modal-mask .rf-rule-row').count() === 0);
  check('全部收起后加分上限仍可编辑', await page.locator('#modal-mask #rf-bonus').count() === 1);

  // 折叠状态下修改分组分值并保存，校验仍生效
  await page.locator('.rf-group-score[data-code="G2"]').evaluate(el => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(120);
  const totalText = (await page.locator('#rf-group-total').textContent()).trim();
  check('折叠下修改分值后合计同步为 105', totalText === '105', totalText);
  dialogs.length = 0;
  await page.locator('#modal-mask .ant-modal-footer .ant-btn-primary').click();
  await page.waitForTimeout(350);
  check('折叠状态不影响保存校验', dialogs.some(m => m.includes('一级分组分值合计必须等于 100') && m.includes('105')), dialogs.join(' || '));

  await page.locator('#modal-mask .rf-legend button', { hasText: '全部展开' }).click();
  await page.waitForTimeout(150);
  check('全部展开后指标/细则行恢复', await page.locator('#modal-mask .rf-ind-row').count() === 13 && await page.locator('#modal-mask .rf-rule-row').count() === 29);

  // 配平状态联动
  const totalTagText = (await page.locator('#rf-group-total-status').textContent()).trim();
  check('总分 105 时显示“多 5 分”', totalTagText === '多 5 分' && (await page.locator('#rf-group-total-status').getAttribute('class')).includes('bad'), totalTagText);
  await page.locator('.rf-group-score[data-code="G3"]').evaluate(el => { el.value = '25'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(120);
  check('总分回到 100 后恢复已配平', (await page.locator('#rf-group-total-status').textContent()).trim() === '已配平');
  await page.locator('.rf-ind-score[data-code="R01"]').evaluate(el => { el.value = '12'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(120);
  const g2BalText = (await page.locator('#rf-balance-G2').textContent()).trim();
  check('组内标准分不足时显示差额标签', /^差 [\d.]+ 分$/.test(g2BalText) && (await page.locator('#rf-balance-G2').getAttribute('class')).includes('bad'), g2BalText);

  // 非适用单元格留空
  const groupUnitCell = (await page.locator('#modal-mask .rf-group-row[data-group="G3"] td').nth(2).innerText()).trim();
  const ruleScoreCell = (await page.locator('#modal-mask .rf-rule-row').first().locator('td').nth(3).innerText()).trim();
  check('非适用单元格留空', groupUnitCell === '' && ruleScoreCell === '', JSON.stringify({ groupUnitCell, ruleScoreCell }));

  // 分值颜色与单位
  const deductColor = await page.locator('#modal-mask .rf-rule-row .rf-point-deduct').first().evaluate(el => getComputedStyle(el).color);
  const bonusColor = await page.locator('#modal-mask .rf-rule-row .rf-point-bonus').first().evaluate(el => getComputedStyle(el).color);
  const bonusBg = await page.locator('#modal-mask #rf-bonus').evaluate(el => getComputedStyle(el).backgroundColor);
  check('扣分红、加分绿', deductColor === 'rgb(255, 77, 79)' && bonusColor === 'rgb(82, 196, 26)', deductColor + ' / ' + bonusColor);
  check('加分上限输入绿色区分', bonusBg === 'rgb(246, 255, 237)', bonusBg);
  check('细则分值带“分”后缀', (await page.locator('#modal-mask .rf-rule-row .rf-point-unit').first().textContent()).trim() === '分');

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