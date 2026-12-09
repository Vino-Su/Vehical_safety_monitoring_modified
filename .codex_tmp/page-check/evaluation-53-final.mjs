import {chromium} from 'playwright';
import fs from 'node:fs';
const out='.codex_tmp/page-check/evaluation-53', checks=[], errors=[];
const check=(name,ok,detail='')=>checks.push({name,ok:!!ok,detail});
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:'Asia/Shanghai'});
page.setDefaultTimeout(8000);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
page.on('dialog',d=>d.accept());
const tab=async text=>page.locator('.ant-tab').filter({hasText:text}).click();
const close=()=>page.locator('#modal-mask .ant-modal-footer button').first().click();
try {
  await page.goto('http://127.0.0.1:9188/'+encodeURIComponent('03-高保真页面')+'/monitor/service/evaluation.html',{waitUntil:'networkidle'});
  await tab('评估规则配置');
  await page.locator('#tab-rules tbody tr').filter({hasText:'RUL-004'}).getByText('编辑',{exact:true}).click();
  check('规则表单标签位于控件左侧',await page.locator('#rf-name').evaluate(input=>{const r=input.getBoundingClientRect(),label=input.closest('.ant-form-item').querySelector('.ant-form-label').getBoundingClientRect();return label.right<=r.left&&Math.abs(label.top-r.top)<10;}));
  await page.locator('#modal-mask').screenshot({path:out+'/rule-editor-1366.png'});
  await page.locator('.rf-group-score[data-code="G2"]').scrollIntoViewIfNeeded();
  await page.locator('#modal-mask').screenshot({path:out+'/rule-model-1366.png'});
  const layout=await page.locator('#rf-model-wrap').evaluate(w=>({table:w.querySelector('table').getBoundingClientRect().right,body:w.closest('.ant-modal-body').getBoundingClientRect().right}));
  check('规则模型位于弹窗可见区域',layout.table<=layout.body+1,layout);
  await close();
  await tab('评估报告管理');
  const oldId=await page.evaluate(()=>window.__evaluationV2.vehicleReports.find(r=>r.ruleId==='RUL-003'&&r.vin==='LSVAA4189N2000001'&&r.genType==='定期生成').reportId);
  await page.locator('#rp-keyword').fill(oldId);await page.locator('#rp-history').selectOption('latest');
  await page.locator('#tab-reports button').filter({hasText:/^查询$/}).click();
  check('报告编号筛选不会让对象最新回退旧报告',(await page.locator('#tab-reports tbody').innerText()).includes('暂无符合条件'));
  await page.locator('#tab-reports button').filter({hasText:/^重置$/}).click();
  for(const [type,file] of [['企业评估报告','report.pdf'],['车辆评估报告','vehicle-report.pdf']]) {
    await page.locator('#rp-type').selectOption(type);
    await page.locator('#tab-reports button').filter({hasText:/^查询$/}).click();
    const download=page.waitForEvent('download');await page.locator('#tab-reports tbody tr').first().getByText('下载PDF',{exact:true}).click();
    await (await download).saveAs(out+'/'+file);
    check(type+'PDF下载',fs.statSync(out+'/'+file).size>1000);
    await page.locator('#tab-reports tbody tr').first().getByText('查看',{exact:true}).click();
    await page.locator('#modal-mask .ant-modal-body').evaluate(el=>{el.scrollTop=0;});
    check(type+'详情快照渲染',(await page.locator('#modal-mask').innerText()).includes('数据截至'));
    await page.locator('#modal-mask').screenshot({path:out+'/'+(type.startsWith('企业')?'enterprise':'vehicle')+'-detail-1366.png'});
    await close();
  }
  await tab('车辆评估报告');await page.locator('#tab-vehicle button').filter({hasText:'手动创建报告'}).click();
  check('手动创建标签位于控件左侧',await page.locator('#vrep-rule').evaluate(input=>input.closest('.ant-form-item').querySelector('.ant-form-label').getBoundingClientRect().right<=input.getBoundingClientRect().left));
  await page.locator('#vrep-rule').selectOption('RUL-012');await page.locator('#modal-mask button').filter({hasText:/^全选$/}).click();
  check('立即选择全部规则10车',await page.locator('.vrep-check:checked').count()===10);
  await page.locator('#vrep-rule').selectOption('RUL-004');
  check('切规则重新加载且清空选择',await page.locator('.vrep-check:checked').count()===0&&await page.locator('.vrep-check').count()===5);
  await close();
  check('1366页面不横向溢出',await page.evaluate(()=>document.querySelector('main').scrollWidth===document.querySelector('main').clientWidth));
  await page.setViewportSize({width:1920,height:1080});
  check('1920页面不横向溢出',await page.evaluate(()=>document.querySelector('main').scrollWidth===document.querySelector('main').clientWidth));
}catch(e){check('执行',false,e.stack);}
finally{check('无JS错误',!errors.length,errors);fs.writeFileSync(out+'/final-result.json',JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({passed:checks.filter(c=>c.ok).length,failed:checks.filter(c=>!c.ok)}));checks.filter(c=>!c.ok).forEach(c=>console.log(c));await browser.close();}
