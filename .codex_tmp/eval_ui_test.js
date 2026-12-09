const { chromium } = require('C:\\Users\\vino\\AppData\\Roaming\\npm\\node_modules\\playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = 'D:\\claude_code_coding\\智能网联汽车安全监测平台';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, urlPath);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
});

(async () => {
  await new Promise(r => server.listen(8799, r));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });

  const out = {};
  await page.goto('http://127.0.0.1:8799/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/service/evaluation.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3500);

  out.tabs = await page.locator('.ant-tab').allTextContents();
  out.param = {
    hasGroupScoreConfig: await page.locator('#tab-params .group-weight-grid').count() > 0,
    hasWeightGroup: (await page.locator('#tab-params').innerText()).includes('基础通行合规'),
    hasIndicatorLibrary: (await page.locator('#tab-params').innerText()).includes('指标库'),
    rows: await page.locator('#tab-params tbody tr').count(),
    headers: await page.locator('#tab-params thead th').allTextContents(),
    hasDeductionDetail: (await page.locator('#tab-params').innerText()).includes('扣分细则')
  };

  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForTimeout(400);
  out.rules = {
    visible: await page.locator('#tab-rules').isVisible(),
    rows: await page.locator('#tab-rules tbody tr').count(),
    headers: await page.locator('#tab-rules thead th').allTextContents()
  };
  await page.getByText('+ 新建规则').click();
  await page.waitForTimeout(400);
  out.ruleModal = {
    open: await page.locator('#modal-mask').count() > 0,
    hasGroupScores: (await page.locator('#modal-mask').innerText()).includes('一级分组分值（权重）分配'),
    hasWeightMode: (await page.locator('#modal-mask').innerText()).includes('权重制'),
    hasGroupTotal: (await page.locator('#modal-mask').innerText()).includes('分组分值合计'),
    text: (await page.locator('#modal-mask').innerText()).replace(/\s+/g, ' ').slice(0, 260)
  };
  await page.locator('#modal-mask').getByText('取消', { exact: true }).click();
  await page.waitForTimeout(300);

  await page.locator('.ant-tab', { hasText: '车辆评估报告' }).click();
  await page.waitForTimeout(400);
  out.vehicle = {
    visible: await page.locator('#tab-vehicle').isVisible(),
    rows: await page.locator('#tab-vehicle tbody tr').count(),
    hasDuration: (await page.locator('#tab-vehicle').innerText()).includes('测试时长')
  };
  await page.locator('#tab-vehicle tbody tr').first().getByText('查看', { exact: true }).click();
  await page.waitForTimeout(700);
  out.vehicleDetail = {
    open: await page.locator('#modal-mask').count() > 0,
    hasGroupScore: (await page.locator('#modal-mask').innerText()).includes('一级分组得分'),
    hasIndicatorSummary: (await page.locator('#modal-mask').innerText()).includes('指标得分汇总'),
    hasPenaltyDetail: (await page.locator('#modal-mask').innerText()).includes('扣分明细')
  };
  await page.locator('#modal-mask').getByText('关闭', { exact: true }).click();
  await page.waitForTimeout(300);

  await page.locator('.ant-tab', { hasText: '企业评估报告' }).click();
  await page.waitForTimeout(400);
  out.enterprise = {
    visible: await page.locator('#tab-enterprise').isVisible(),
    rows: await page.locator('#tab-enterprise tbody tr').count(),
    hasRank: (await page.locator('#tab-enterprise').innerText()).includes('排名'),
    has110Range: (await page.locator('#tab-enterprise').innerText()).includes('1 ~ 110'),
    maxScore: await page.evaluate(() => Math.max.apply(null, enterpriseReports.map(r => r.score)))
  };
  await page.locator('#tab-enterprise tbody tr').first().getByText('查看', { exact: true }).click();
  await page.waitForTimeout(700);
  out.enterpriseDetail = {
    open: await page.locator('#modal-mask').count() > 0,
    hasVehicles: (await page.locator('#modal-mask').innerText()).includes('企业测试车辆信息'),
    hasBonus: (await page.locator('#modal-mask').innerText()).includes('加分记录'),
    has110Note: (await page.locator('#modal-mask').innerText()).includes('总分最高 110 分')
  };
  await page.locator('#modal-mask').getByText('关闭', { exact: true }).click();
  await page.waitForTimeout(300);

  await page.locator('.ant-tab', { hasText: '评估报告管理' }).click();
  await page.waitForTimeout(400);
  out.reports = {
    visible: await page.locator('#tab-reports').isVisible(),
    rows: await page.locator('#tab-reports tbody tr').count(),
    checks: await page.locator('#tab-reports .report-check').count(),
    hasBatchExport: (await page.locator('#tab-reports').innerText()).includes('批量导出 Excel')
  };

  out.errors = errors;
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });