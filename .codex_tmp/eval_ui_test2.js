const { chromium } = require('C:\\Users\\vino\\AppData\\Roaming\\npm\\node_modules\\playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = 'D:\\claude_code_coding\\智能网联汽车安全监测平台';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  fs.readFile(path.join(root, p), (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
});
(async () => {
  await new Promise(r => server.listen(8798, r));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });
  const out = {};
  await page.goto('http://127.0.0.1:8798/03-%E9%AB%98%E4%BF%9D%E7%9C%9F%E9%A1%B5%E9%9D%A2/monitor/service/evaluation.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3500);

  await page.locator('#tab-params tbody tr').filter({ hasText: 'R01' }).first().getByText('编辑', { exact: true }).click();
  await page.waitForTimeout(400);
  out.indicatorModal = {
    open: await page.locator('#modal-mask').count() > 0,
    hasOriginalName: (await page.locator('#modal-mask').innerText()).includes('指标名称（需求原文）'),
    hasCap: (await page.locator('#modal-mask').innerText()).includes('单项扣分封顶'),
    hasWeight: (await page.locator('#modal-mask').innerText()).includes('默认权重')
  };
  await page.locator('#modal-mask').getByText('保存', { exact: true }).click();
  await page.waitForTimeout(300);
  out.indicatorSaved = await page.locator('#modal-mask').count() === 0;

  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForTimeout(400);
  await page.locator('#tab-rules tbody tr').first().getByText('查看配置', { exact: true }).click();
  await page.waitForTimeout(400);
  out.ruleDetail = {
    open: await page.locator('#modal-mask').count() > 0,
    hasGroupScore: (await page.locator('#modal-mask').innerText()).includes('一级分组分值'),
    hasBonusCap: (await page.locator('#modal-mask').innerText()).includes('加分项上限')
  };
  await page.locator('#modal-mask').getByText('关闭', { exact: true }).click();
  await page.waitForTimeout(300);

  await page.locator('.ant-tab', { hasText: '车辆评估报告' }).click();
  await page.waitForTimeout(400);
  await page.locator('#tab-vehicle').getByText('+ 手动创建报告').click();
  await page.waitForTimeout(400);
  out.createVehicle = {
    open: await page.locator('#modal-mask').count() > 0,
    hasVehicleSelect: await page.locator('#vrep-vehicle').count() === 1,
    hasRuleSelect: await page.locator('#vrep-rule').count() === 1
  };
  await page.locator('#modal-mask').getByText('取消', { exact: true }).click();
  await page.waitForTimeout(300);

  await page.locator('.ant-tab', { hasText: '评估规则配置' }).click();
  await page.waitForTimeout(300);
  await page.getByText('+ 新建规则').click();
  await page.waitForTimeout(300);
  await page.locator('#rule-name').fill('自测规则');
  await page.locator('#modal-mask').getByText('提交创建').click();
  await page.waitForTimeout(400);
  out.newRule = {
    rows: await page.locator('#tab-rules tbody tr').count(),
    hasNew: (await page.locator('#tab-rules').innerText()).includes('自测规则')
  };

  out.errors = errors;
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });