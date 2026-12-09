import fs from 'node:fs';
const file = '03-高保真页面/monitor/service/evaluation-v2.js';
let s = fs.readFileSync(file,'utf8');
function change(a,b) { if (!s.includes(a)) throw new Error('Missing: '+a.slice(0,100)); s=s.replace(a,b); }
function section(a,b,value) { const i=s.indexOf(a),j=s.indexOf(b,i+a.length); if(i<0||j<0) throw new Error(a); s=s.slice(0,i)+value.trimEnd()+'\n'+s.slice(j); }
section('  function syncModelFromDOM()', '  function submitRuleForm()', `
  function syncModelFromDOM() {
    var m = ruleDraft.model;
    document.querySelectorAll('.rf-group-score').forEach(function (inp) { m.groupScores[inp.dataset.code] = readNumber(inp.value); });
    document.querySelectorAll('.rf-ind-score').forEach(function (inp) { findModelIndicator(m, inp.dataset.code).stdScore = readNumber(inp.value); });
    document.querySelectorAll('.rf-ind-cap').forEach(function (inp) { findModelIndicator(m, inp.dataset.code).cap = inp.value === '' ? null : readNumber(inp.value); });
    document.querySelectorAll('.rf-case-points').forEach(function (inp) { findModelIndicator(m, inp.dataset.code).rules[Number(inp.dataset.idx)].points = readNumber(inp.value); });
    if ($('rf-bonus')) m.bonusCap = readNumber($('rf-bonus').value);
    ['excellent','good','pass'].forEach(function (key) { if ($('rf-lv-' + key)) m.levels[key] = readNumber($('rf-lv-' + key).value); });
  }
  function validateRuleDraft() {
    var m = ruleDraft.model, start = $('rf-start').value, end = $('rf-end').value;
    if (!$('rf-name').value.trim()) return '请填写规则名称';
    if (!start || !end) return '请填写生效开始和结束日期';
    var ym = start.slice(0,7);
    if (start !== ym + '-01' || end !== lastDayOfMonth(ym)) return '生效范围必须为同一完整自然月';
    if (!$('rf-disabled').checked) {
      var conflict = rulesData.find(function (r) { return r.id !== ruleDraft.id && !r.manuallyDisabled && r.vehicleType === $('rf-type').value && r.effectiveStart.slice(0,7) === ym; });
      if (conflict) return '同一适用对象、同一月份只允许一条未停用规则，已存在 ' + conflict.id + '；请保留停用或调整月份/适用对象';
    }
    for (var gi = 0; gi < GROUPS.length; gi++) {
      var group = GROUPS[gi];
      if (!validNumber(m.groupScores[group.code])) return group.name + '分组分值必填，须为非负有限数且最多 2 位小数';
    }
    for (var i = 0; i < m.indicators.length; i++) {
      var ind = m.indicators[i];
      if (ind.mode !== 'bonus' && !validNumber(ind.stdScore)) return ind.code + ' 标准分值必填，须为非负有限数且最多 2 位小数';
      if (ind.cap != null && !validNumber(ind.cap)) return ind.code + ' 封顶须为非负有限数且最多 2 位小数';
      if (ind.mode !== 'bonus' && ind.cap != null && ind.cap > ind.stdScore) return ind.code + ' 单项封顶不得超过指标标准分值，请调整封顶';
      for (var ci = 0; ci < ind.rules.length; ci++) {
        if (ind.rules[ci].enabled !== false && !validNumber(ind.rules[ci].points)) return ind.code + ' 细则分值必填，须为非负有限数且最多 2 位小数';
      }
    }
    var total = GROUPS.reduce(function (sum,g) { return sum + cents(m.groupScores[g.code]); },0);
    if (total !== 10000) return '一级分组分值合计必须等于 100，当前合计：' + total/100;
    for (var j = 0; j < GROUPS.length; j++) {
      var g = GROUPS[j], sum = groupStdSum(m,g.code), weight = m.groupScores[g.code];
      if (cents(sum) !== cents(weight)) return g.name + '组内合计 ' + sum + '，分组分值 ' + weight + '，' + balanceInfo(sum,weight).text;
    }
    if (!validNumber(m.bonusCap) || m.bonusCap > 10) return '加分项上限须为 0~10，最多 2 位小数';
    var lv = m.levels;
    if (![lv.excellent,lv.good,lv.pass].every(validNumber)) return '等级阈值必填，须为非负有限数且最多 2 位小数';
    if (!(lv.excellent > lv.good && lv.good > lv.pass)) return '等级阈值须满足优秀 > 良好 > 合格 ≥ 0';
    return null;
  }
  function snapshotForRule(r) {
    var snapshot = deepClone(r); delete snapshot.versions;
    snapshot.time = nowStr(); return snapshot;
  }
`);
// Three report lists share object-latest semantics; apply outcome filters only afterwards.
section('  function vehicleFiltered()', '  // ===== 车辆评估报告', `
  function ruleOptions(reports, value) {
    var rules = {};
    reports.forEach(function (r) { rules[r.ruleId] = r.ruleName; });
    return '<option value="">全部规则</option>' + Object.keys(rules).map(function (id) {
      return '<option value="' + id + '"' + (value === id ? ' selected' : '') + '>' + id + ' · ' + esc(rules[id]) + '</option>';
    }).join('');
  }
  function latestObjects(list, keyFn, enabled) {
    list.sort(cmpGenDesc);
    if (!enabled) return list;
    var seen = {};
    return list.filter(function (r) { var key = keyFn(r); if (seen[key]) return false; seen[key] = true; return true; });
  }
  function scopeControl(id, latestOnly) {
    return '<div class="filter-item"><label for="' + id + '">报告范围</label><select id="' + id + '" class="ant-input"><option value=""' + (!latestOnly ? ' selected' : '') + '>全部报告（含历史）</option><option value="latest"' + (latestOnly ? ' selected' : '') + '>仅对象最新</option></select></div>';
  }
  function vehicleFiltered() {
    var st = UI.vehicle;
    var list = vehicleReports.filter(function (r) {
      return (!st.ruleId || r.ruleId === st.ruleId) && (!st.enterprise || r.enterprise === st.enterprise) &&
        (!st.keyword || (r.vin + ' ' + r.plate).toLowerCase().includes(st.keyword.toLowerCase()));
    });
    return latestObjects(list,function (r) { return r.vin; },st.latestOnly).filter(function (r) {
      return (!st.level || r.level === st.level) && (!st.genType || r.genType === st.genType) &&
        (!st.periodStart || r.periodEnd >= st.periodStart) && (!st.periodEnd || r.periodStart <= st.periodEnd);
    });
  }
  function enterpriseFiltered() {
    var st = UI.enterprise;
    var list = enterpriseReports.filter(function (r) { return (!st.ruleId || r.ruleId === st.ruleId) && (!st.keyword || r.name.toLowerCase().includes(st.keyword.toLowerCase())); });
    return latestObjects(list,function (r) { return r.name; },st.latestOnly).filter(function (r) {
      return (!st.level || r.level === st.level) && (!st.genType || r.genType === st.genType) &&
        (!st.periodStart || r.periodEnd >= st.periodStart) && (!st.periodEnd || r.periodStart <= st.periodEnd);
    });
  }
  function reportStatusTag(r) {
    return r.isLatest ? '<span class="ant-tag ant-tag-success">周期有效</span>' : '<span class="ant-tag ant-tag-default">历史</span>';
  }
`);
for (const [prefix,state] of [['vf','vehicle'],['ef','enterprise'],['rp','reports']]) {
  const old = `    html += '<div class="filter-item"><label>报告状态</label><select id="${prefix}-history" class="ant-input"><option value=""' + (!st.includeHistory ? ' selected' : '') + '>最新报告</option><option value="1"' + (st.includeHistory ? ' selected' : '') + '>含历史报告</option></select></div>';`;
  change(old,`    html += '<div class="filter-item"><label for="${prefix}-rule">评估规则</label><select id="${prefix}-rule" class="ant-input">' + ruleOptions(${state === 'reports' ? 'allReports()' : state+'Reports'}, st.ruleId) + '</select></div>';
    html += scopeControl('${prefix}-history',st.latestOnly);`);
  change(`st.includeHistory = $('${prefix}-history').value === '1';`, `st.latestOnly = $('${prefix}-history').value === 'latest';\n    st.ruleId = $('${prefix}-rule').value;`);
}
change("UI.vehicle.includeHistory = false;", "UI.vehicle.latestOnly = false; UI.vehicle.ruleId = '';");
change("UI.enterprise.includeHistory = false;", "UI.enterprise.latestOnly = false; UI.enterprise.ruleId = '';");
change("st.includeHistory = false;", "st.latestOnly = false; st.ruleId = '';");
for (const [fn,prefix] of [['queryVehicles','vf'],['queryEnterprises','ef'],['queryReports','rp']]) {
  change(`  function ${fn}() {`, `  function ${fn}() {\n    if ($('${prefix}-start').value && $('${prefix}-end').value && $('${prefix}-start').value > $('${prefix}-end').value) { alert('开始日期不得晚于结束日期，已保留原查询结果'); return; }`);
}
// Actual source fields are retained for PDF and audit exports.
s=s.replaceAll("ruleName: r.ruleName, ruleVersion: r.ruleVersion, period: r.period,", "ruleId: r.ruleId, ruleName: r.ruleName, ruleVersion: r.ruleVersion, period: r.period, periodStart: r.periodStart, periodEnd: r.periodEnd, dataCutoff: r.dataCutoff, generationOrder: r.generationOrder,");
section('  function reportFiltered()', '  function renderReports()', `
  function reportFiltered() {
    var st = UI.reports;
    var list = allReports().filter(function (r) {
      if (st.ruleId && r.ruleId !== st.ruleId) return false;
      if (st.type && r.reportType !== st.type) return false;
      return !st.keyword || (r.reportId + ' ' + r.target + ' ' + r.owner).toLowerCase().includes(st.keyword.toLowerCase());
    });
    return latestObjects(list,function (r) { return r.reportType + '|' + (r.reportType === '车辆评估报告' ? r.target.split(' / ')[0] : r.owner); },st.latestOnly).filter(function (r) {
      var date = r.genTime.slice(0,10);
      return (!st.dateStart || date >= st.dateStart) && (!st.dateEnd || date <= st.dateEnd);
    });
  }
`);
// Rule and candidate selection includes historical catch-up and all-vehicle scope.
s=s.replaceAll("rulesData.filter(function (r) { return ruleStatus(r) === '生效中'; })", "rulesData.filter(eligibleRule).sort(function (a,b) { return b.effectiveStart.localeCompare(a.effectiveStart); })");
s=s.replaceAll('暂无生效中的评估规则，无法手动生成报告','暂无已开始且未停用的规则，无法生成或补报');
s=s.replaceAll("var vs = vehicleLedger.filter(function (v) { return v.type === rule.vehicleType; });", "var vs = vehicleLedger.filter(function (v) { return matchesRule(v,rule); });");
s=s.replaceAll("v.enterprise === e && v.type === rule.vehicleType", "v.enterprise === e && matchesRule(v,rule)");
s=s.replaceAll("var vs = vehicleLedger.filter(function (v) { return v.enterprise === e; });", "var vs = vehicleLedger.filter(function (v) { return v.enterprise === e && matchesRule(v,rule); });");
for (const [prefix,fn] of [['vrep','onVehicleRuleChange'],['erep','onEnterpriseRuleChange']]) {
  change(`    var box = $('${prefix}-list');`, `    var box = $('${prefix}-list');\n    if (rule) { $('${prefix}-start').value = rule.effectiveStart; $('${prefix}-end').value = rule.effectiveEnd; updateReportCutoff('${prefix}'); }`);
  const err = `    if (!start || !end) { alert('请填写评估开始和结束时间'); return; }
    if (start > end) { alert('评估开始时间不得晚于结束时间'); return; }
    if (start < rule.effectiveStart || end > rule.effectiveEnd) { alert('评估周期必须在规则生效范围 ' + rule.effectiveStart + ' ~ ' + rule.effectiveEnd + ' 内'); return; }`;
  change(err, `    var error = generationError(rule,start,end);\n    if (error) { alert(error); return; }`);
  change(`id="${prefix}-end" value="' + lastDayOfMonth(ym) + '"`, `id="${prefix}-end" onchange="updateReportCutoff(' + "'${prefix}'" + ')" value="' + lastDayOfMonth(ym) + '"`);
  change(`id="${prefix}-start" value="' + ym + '-01"`, `id="${prefix}-start" onchange="updateReportCutoff(' + "'${prefix}'" + ')" value="' + ym + '-01"`);
  change(`id="${prefix}-note"`, `id="${prefix}-note"`);
  change(`    openModal('手动创建${prefix==='vrep'?'车辆':'企业'}评估报告', html, {`, `    html += '<p class="text-xs text-[#00000073] mb-3" id="${prefix}-cutoff"></p>';\n    html += '<p class="text-xs text-[#00000073] mb-3">已过期且未停用规则可用于历史补报；切换规则后重新选择对象。${prefix==='erep'?'只纳入本规则匹配车辆，可直接计算车辆结果，不强制生成车辆报告。':''}</p>';\n    openModal('手动创建${prefix==='vrep'?'车辆':'企业'}评估报告', html, {`);
}
change("if (v.type !== rule.vehicleType) return;", "if (!matchesRule(v,rule)) return;");
change("      ensureVehicleReports(e, rule, start, end, idx * 20);\n", "");
// Replace stale score descriptions throughout the active implementation.
s=s.replaceAll('按企业全部车辆最新结果汇总','仅汇总本规则适用车辆');
s=s.replaceAll('1 ~ 110','1 ~ 100');
s=s.replaceAll('加分上限（额外加分，不计入 100 分基础分）','保留加分上限，本期暂不计算');
s=s.replaceAll('额外加分</span>','本期暂不计算</span>');
s=s.replaceAll('本快照仅记录已启用细则及其分值','本快照保留全部细则启停和分值，表内展开已启用细则；加分本期暂不计算');
s=s.replaceAll('type="number" min="0"','type="number" step="0.01" min="0"');
s=s.replaceAll('type="number" value="','type="number" step="0.01" min="0" value="');
// List and detail PDF buttons all download the same frozen report.
s=s.replaceAll("onclick=\"alert(\\'PDF报告下载中...\\')\"", "onclick=\"downloadReportPdf(\\'' + r.reportId + '\\')\"");
change("var vehicle = null;\n    vehicleLedger.forEach(function (v) { if (v.vin === r.vin) vehicle = v; });", "var vehicle = { status: r.vehicleStatus }; ");
for (const reportType of ['车辆','企业']) {
  const needle = reportType==='车辆' ? `    html += '<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';` : `    html += '<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';`;
  // first occurrence per successive loop
  const start = s.indexOf(reportType==='车辆'?'  function openVehicleReportDetail':'  function openEnterpriseReportDetail');
  const pos=s.indexOf(needle,start); if(pos<0) throw new Error('detail');
  s=s.slice(0,pos)+`    html += '<div class="summary-strip"><span>数据截至 <b>' + r.dataCutoff + '</b>（北京时间）</span><span>规则 <b>' + r.ruleId + ' / ' + r.ruleVersion + '</b></span><span>加分 <b>本期暂不计算</b></span><span>' + r.dataMode + '</span></div>';\n`+s.slice(pos);
}
change("    html += '<tr><td class=\"font-semibold\">加分项（额外加分）</td><td class=\"text-right\">上限 ' + r.ruleSnapshot.bonusCap + '</td><td class=\"text-right\">—</td><td class=\"text-right\">—</td><td class=\"text-right\" style=\"color:#52c41a\">+' + r.bonus + '</td><td class=\"text-right font-semibold\">' + r.bonus + '</td></tr>';", "    html += '<tr><td>加分项</td><td colspan=\"5\">本期暂不计算，仅保留配置</td></tr>';");
change('企业得分 = 各一级分组得分合计（基础分满分 100）+ 加分项（上限 10），总分最高 110 分、下限 1 分；组内扣分 = 企业级指标有效扣分 + 企业全部车辆车辆级指标有效扣分汇总，车辆级扣分按每车周期内最新报告汇总一次。', '企业得分 = 各一级分组得分合计，综合得分限制为 1~100 分；加分本期暂不计算。只汇总本规则适用车辆，每车仅取同规则、版本、周期及截止时间的一份结果；无匹配报告时直接计算并固化。');
change('本周期无加分记录','本期暂不计算：B01~B04 无可用数据，仅保留配置');
change('<th>车辆状态</th></tr></thead><tbody>', '<th>车辆状态</th><th>评价结果来源</th></tr></thead><tbody>');
change("+ v.status + '</span></td></tr>';", "+ v.status + '</span></td><td class=\"text-xs\">' + esc(v.source) + '</td></tr>';");
s=s.replaceAll("r.avgNormal + '</div>", "(r.avgNormal == null ? '—' : r.avgNormal) + '</div>");
s=s.replaceAll("x.vin === r.vin && x.isLatest", "x.vin === r.vin && x.ruleId === r.ruleId && x.isLatest");
s=s.replaceAll("x.name === r.name && x.isLatest", "x.name === r.name && x.ruleId === r.ruleId && x.isLatest");
s=s.replaceAll("max: 110", "max: 100");
// Draw each point's own pass threshold rather than the current report's threshold.
s=s.replaceAll("markLine: { silent: true, symbol: 'none', data: [{ yAxis: lv.pass, lineStyle: { color: '#f5222d', type: 'dashed' }, label: { formatter: '合格线' } }] }", "name: '得分'");
s=s.replaceAll("name: '得分' }],", "name: '得分' }, { name: '该版本合格线', type: 'line', symbol: 'none', lineStyle: { color: '#f5222d', type: 'dashed' }, data: points.map(function (x) { return x.ruleSnapshot.levels.pass; }) }],");
// Ranking is scoped to each rule; ambiguous tied ranks remain explicitly pending.
s=s.replaceAll("(r.rank || '-')", "(r.rankPending ? '同分待定' : (r.rank || '—'))");
s=s.replace("当前周期排名第 ' + r.rank + ' 名", "同规则同周期排名：' + (r.rankPending ? '同分名次待确认' : r.rank + ' 名') + '");
// Snapshot metadata is visible independently of current rule names/status.
change("var html = '<p class=\"mb-3\"><b>版本：</b>' + snap.version", "var html = '<p class=\"mb-2\"><b>规则：</b>' + esc(snap.name) + '（' + snap.id + '）　<b>适用对象：</b>' + snap.vehicleType + '　<b>手动停用：</b>' + (snap.manuallyDisabled ? '是' : '否') + '</p><p class=\"mb-3\"><b>版本：</b>' + snap.version");
fs.writeFileSync(file,s);
