import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
import http from 'http';

const root = process.cwd();
const rel = '03-高保真页面/monitor/service/evaluation.html';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
  res.setHeader('Content-Type', mime[path.extname(p).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/${rel.split('/').map(encodeURIComponent).join('/')}`;
const candidates = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
const executablePath = candidates.find(fs.existsSync);
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
const failed = [];
const dialogs = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('requestfailed', r => failed.push(r.url() + ' :: ' + (r.failure()?.errorText || '')));
page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });

const out = { url, checks: [] };
const check = (name, ok, detail = '') => out.checks.push({ name, ok, detail });

try {
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForTimeout(1200);

  check('默认参数tab渲染', await page.locator('#tab-params .ant-table').count() > 0);
  check('参数表含G2行', (await page.locator('#tab-params').innerText()).includes('运行合规（G2）'));

  const paramsText = await page.locator('#tab-params').innerText();
  check('参数页声明仅维护细则启停', paramsText.includes('本页仅维护细则启停') && paramsText.includes('仅控制细则可用性'));
  check('参数页无指标编辑入口', await page.locator('#tab-params button', { hasText: '编辑' }).count() === 0);
  check('参数页提供去规则配置入口', paramsText.includes('去评估规则配置设置分值'));

  // 联动：参数页停用细则后，规则表单不展示该细则且无启停开关
  const firstCase = (await page.locator('#tab-params .pl-case').first().innerText()).replace(/（.*$/, '');
  await page.locator('#tab-params .toggle-switch .toggle-slider').first().click();
  await page.locator('#tab-params button', { hasText: '去评估规则配置设置分值' }).click();
  await page.waitForTimeout(200);
  check('参数页可跳转规则配置tab', await page.locator('.ant-tab.active', { hasText: '评估规则配置' }).count() === 1);
  await page.locator('#tab-rules button', { hasText: '新建规则' }).click();
  await page.waitForTimeout(250);
  const linkModal = await page.locator('#modal-mask .ant-modal-body').innerText();
  check('规则表单声明可用细则来自参数配置', linkModal.includes('可用细则来自评估参数配置') && linkModal.includes('可用细则 2/3'));
  check('规则表单不提供细则启停开关', await page.locator('#modal-mask .rf-case-enabled').count() === 0);
  check('参数页停用的细则不出现在规则表单', !linkModal.includes(firstCase), 'case=' + firstCase);
  await page.locator('#modal-mask .ant-modal-footer button', { hasText: '取消' }).click();
  await page.waitForTimeout(200);
  await page.locator('.ant-tab', { hasText: '评估参数配置' }).click();
  await page.waitForTimeout(200);
  await page.locator('#tab-params .toggle-switch .toggle-slider').first().click();

  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForTimeout(200);
  const rulesText = await page.locator('#tab-rules').innerText();
  check('规则tab渲染', rulesText.includes('规则列表'));
  check('规则含立即生成入口', rulesText.includes('立即生成'));
  check('规则含月度说明', rulesText.includes('评估周期为月度'));

  await page.locator('.ant-tab', { hasText: '车辆评估报告' }).click();
  await page.waitForTimeout(200);
  const vText = await page.locator('#tab-vehicle').innerText();
  check('车辆报告列表渲染', vText.includes('车辆评估报告列表'));
  const historyRows = await page.locator('#tab-vehicle tbody tr', { hasText: '历史' }).count();
  check('车辆列表默认只展示最新报告', historyRows === 0, 'historyRows=' + historyRows);
  check('车辆列表显示参与分值75', vText.includes('默认 75'));
  const vRows = await page.locator('#tab-vehicle tbody tr').count();
  check('车辆列表有数据', vRows >= 10, 'rows=' + vRows);

  // 最新报告：9月重复报告只保留1条最新
  const dupInfo = await page.evaluate(() => {
    const list = window.__evaluationV2.vehicleReports.filter(r => r.vin === 'LSVAA4189N2000001' && r.periodKey === '2026-09');
    return { total: list.length, latest: list.filter(r => r.isLatest).length };
  });
  check('9月重复报告仅1条最新', dupInfo.total === 2 && dupInfo.latest === 1, JSON.stringify(dupInfo));

  // 手动创建：多选与全选
  await page.locator('#tab-vehicle button', { hasText: '手动创建报告' }).click();
  await page.waitForTimeout(300);
  check('车辆手动生成弹窗打开', await page.locator('#vrep-rule').count() === 1);
  const pickCount = await page.locator('.vrep-check').count();
  check('车辆多选清单渲染', pickCount > 1, 'vehicles=' + pickCount);
  await page.locator('button', { hasText: '全选' }).first().click();
  check('车辆全选计数', (await page.locator('#vrep-count').innerText()) === String(pickCount));
  await page.locator('.ant-modal-footer button', { hasText: '生成报告' }).click();
  await page.waitForTimeout(500);
  check('车辆生成成功提示', dialogs.some(d => d.includes('份车辆评估报告')), dialogs.join('|'));
  const vTextAfter = await page.locator('#tab-vehicle').innerText();
  check('车辆列表出现12月手动报告', vTextAfter.includes('2026年12月') && vTextAfter.includes('手动创建'));

  // 历史报告筛选
  await page.fill('#vf-keyword', 'LSVAA4189N2000001');
  await page.selectOption('#vf-history', '1');
  await page.locator('#tab-vehicle button', { hasText: '查询' }).click();
  await page.waitForTimeout(300);
  const historyRows2 = await page.locator('#tab-vehicle tbody tr', { hasText: '历史' }).count();
  check('切换含历史后可查看历史报告', historyRows2 >= 1, 'historyRows=' + historyRows2);
  await page.locator('#tab-vehicle button', { hasText: '重置' }).click();
  await page.waitForTimeout(300);

  // 车辆详情
  await page.locator('#tab-vehicle tbody tr').first().locator('button', { hasText: '查看' }).click();
  await page.waitForTimeout(500);
  const vDetail = await page.locator('#modal-mask .ant-modal-body').innerText();
  check('车辆详情含归一化说明', vDetail.includes('车辆参与分值合计'));
  check('车辆详情企业级指标不参与', vDetail.includes('R03/R08/R09 不参与车辆得分'));
  check('车辆详情趋势图渲染', await page.locator('#vTrendChart canvas').count() > 0);
  await page.locator('#modal-mask .ant-modal-footer button', { hasText: '关闭' }).click();
  await page.waitForTimeout(200);

  await page.locator('.ant-tab', { hasText: '企业评估报告' }).click();
  await page.waitForTimeout(250);
  const eText = await page.locator('#tab-enterprise').innerText();
  check('企业报告列表渲染', eText.includes('企业评估报告列表'));
  check('企业列表含排名', eText.includes('排名'));
  check('企业列表含总分范围110', eText.includes('1 ~ 110'));

  await page.locator('#tab-enterprise button', { hasText: '手动创建报告' }).click();
  await page.waitForTimeout(300);
  const ePick = await page.locator('.erep-check').count();
  check('企业多选清单渲染', ePick > 1, 'enterprises=' + ePick);
  await page.locator('button', { hasText: '全选' }).first().click();
  check('企业全选计数', (await page.locator('#erep-count').innerText()) === String(ePick));
  await page.locator('.ant-modal-footer button', { hasText: '生成报告' }).click();
  await page.waitForTimeout(600);
  check('企业生成成功提示', dialogs.some(d => d.includes('份企业评估报告')), dialogs.join('|'));

  await page.locator('#tab-enterprise tbody tr').first().locator('button', { hasText: '查看' }).click();
  await page.waitForTimeout(600);
  const eDetail = await page.locator('#modal-mask .ant-modal-body').innerText();
  check('企业详情含企业级+车辆级扣分列', eDetail.includes('企业级指标扣分') && eDetail.includes('车辆级指标汇总扣分'));
  check('企业详情含车辆级汇总明细', eDetail.includes('车辆级指标汇总明细'));
  check('企业详情图表渲染', await page.locator('#ePieChart canvas').count() > 0 && await page.locator('#eTrendChart canvas').count() > 0);
  await page.locator('#modal-mask .ant-modal-footer button', { hasText: '关闭' }).click();
  await page.waitForTimeout(200);

  const rankInfo = await page.evaluate(() => {
    const list = window.__evaluationV2.enterpriseReports;
    return {
      historyRanked: list.filter(r => !r.isLatest && r.rank > 0).length,
      latestUnranked: list.filter(r => r.isLatest && !(r.rank > 0)).length,
      latestYes: list.filter(r => r.isLatest).length
    };
  });
  check('仅最新企业报告参与排名', rankInfo.historyRanked === 0 && rankInfo.latestUnranked === 0, JSON.stringify(rankInfo));

  await page.locator('.ant-tab', { hasText: '评估报告管理' }).click();
  await page.waitForTimeout(250);
  const rText = await page.locator('#tab-reports').innerText();
  check('报告管理列表渲染', rText.includes('评估报告统一管理'));
  check('报告管理含RPT编号', /RPT\d{6}\d{3}/.test(rText));
  check('报告管理含历史筛选', rText.includes('含历史报告'));
  const rRows = await page.locator('#tab-reports tbody tr').count();
  check('报告管理有数据', rRows >= 10, 'rows=' + rRows);
  check('报告管理分页存在', await page.locator('#pagerBarReport').count() === 1);

  const idInfo = await page.evaluate(() => {
    const all = [...window.__evaluationV2.vehicleReports, ...window.__evaluationV2.enterpriseReports];
    const ids = all.map(r => r.reportId);
    const dup = all.find(r => r.vin === 'LSVAA4189N2000001' && r.periodKey === '2026-09' && r.isLatest);
    return {
      total: ids.length,
      unique: new Set(ids).size,
      badPattern: ids.filter(id => !/^RPT\d{6}\d{3}$/.test(id)).length,
      dupMonthMatch: dup ? dup.reportId.slice(3, 9) === dup.genTime.slice(0, 7).replace('-', '') : false,
      dupId: dup ? dup.reportId + '@' + dup.genTime : ''
    };
  });
  check('报告编号全局唯一且格式统一', idInfo.unique === idInfo.total && idInfo.badPattern === 0, JSON.stringify(idInfo));
  check('重复报告编号与生成月份一致', idInfo.dupMonthMatch, idInfo.dupId);

  // 未勾选导出提示
  await page.locator('#tab-reports button', { hasText: '批量导出 CSV' }).click();
  await page.waitForTimeout(200);
  check('未勾选导出提示', dialogs.some(d => d.includes('请先勾选')), dialogs.join('|'));

  // 勾选并导出
  await page.locator('#tab-reports tbody tr input.rf-check').first().check();
  check('勾选计数更新', (await page.locator('#report-selected-count').innerText()) === '1');
  const downloadPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.locator('#tab-reports button', { hasText: '批量导出 CSV' }).click();
  const dl = await downloadPromise;
  check('CSV导出触发下载', dl !== null && dl.suggestedFilename().endsWith('.csv'), dl ? dl.suggestedFilename() : 'no download');

  const xlsPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.locator('#tab-reports button', { hasText: '批量导出 Excel' }).click();
  const xls = await xlsPromise;
  check('Excel导出触发下载', xls !== null && xls.suggestedFilename().endsWith('.xls'), xls ? xls.suggestedFilename() : 'no download');

  // 分页与跨页勾选保留
  await page.locator('#pagerBarReport .pg-page-item[data-page="2"]').click();
  await page.waitForTimeout(300);
  check('报告分页可切换第2页', (await page.locator('#pagerBarReport .pg-page-active').innerText()) === '2');
  await page.locator('#pagerBarReport .pg-page-item[data-page="1"]').click();
  await page.waitForTimeout(300);
  check('跨页勾选状态保留', await page.locator('#tab-reports tbody tr input.rf-check').first().isChecked());

  // 规则表单：完整模型快照
  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForTimeout(200);
  await page.locator('#tab-rules button', { hasText: '新建规则' }).click();
  await page.waitForTimeout(300);
  const ruleModal = await page.locator('#modal-mask .ant-modal-body').innerText();
  check('新建规则含分组分值配置', ruleModal.includes('分组分值') && ruleModal.includes('须等于 100'));
  check('新建规则含指标标准分值配置', ruleModal.includes('标准分值'));
  check('新建规则含扣分细则配置', ruleModal.includes('扣分细则'));
  check('新建规则含等级阈值', ruleModal.includes('等级阈值'));
  check('新建规则含完整计分模型说明', ruleModal.includes('计分模型：一级分组与指标标准分值'));

  // 分组分值不合计100时阻止保存
  const g2 = page.locator('#modal-mask .rf-group-score[data-code="G2"]');
  await g2.fill('40');
  await g2.press('Tab');
  await page.locator('#modal-mask .ant-modal-footer button', { hasText: '提交创建' }).click();
  await page.waitForTimeout(300);
  check('一级分组合计不等于100时阻止保存', dialogs.some(d => d.includes('一级分组') || d.includes('100')), dialogs.slice(-2).join('|'));
  check('校验失败弹窗保留', await page.locator('#modal-mask .ant-modal').count() === 1);
  await page.locator('#modal-mask .ant-modal-footer button', { hasText: '取消' }).click();
  await page.waitForTimeout(200);

  // 规则立即生成（当前月）
  const beforeGen = await page.evaluate(() => window.__evaluationV2.vehicleReports.length);
  const decRuleRow = page.locator('#tab-rules tbody tr', { hasText: '2026年12月测试车辆评估规则' });
  await decRuleRow.locator('button', { hasText: '立即生成' }).click();
  await page.waitForTimeout(700);
  const afterGen = await page.evaluate(() => window.__evaluationV2.vehicleReports.length);
  check('规则立即生成按当前月批量生成', afterGen - beforeGen === 5 && dialogs.some(d => d.includes('份车辆评估报告')), 'before=' + beforeGen + ',after=' + afterGen);
} catch (e) {
  out.fatal = e.message;
}

out.errors = errors;
out.failed = failed.filter(x => !x.includes('favicon'));
out.dialogs = dialogs;
out.pass = !out.fatal && out.checks.every(c => c.ok) && out.errors.filter(e => !e.includes('Failed to load resource')).length === 0 && out.failed.length === 0;
console.log(JSON.stringify(out, null, 2));
await browser.close();
server.close();