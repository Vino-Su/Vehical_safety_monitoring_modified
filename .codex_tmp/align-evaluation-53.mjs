import fs from 'node:fs';
const target = '03-高保真页面/monitor/service/evaluation-v2.js';
let source = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
function section(start, end, replacement) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('Missing section: ' + start);
  source = source.slice(0, a) + replacement.trimEnd() + '\n' + source.slice(b);
}
function replace(a, b) {
  if (!source.includes(a)) throw new Error('Missing replacement: ' + a.slice(0, 100));
  source = source.replace(a, b);
}

section('  function casePool(', '  function refreshLatestFlags()', `
  // 固定、可追溯的原型输入；没有任何随机命中，不代表已接入业务系统。
  var SAMPLE_PROFILES = [
    [['R01',0,2],['R01',0,3],['R04',0,4]], [['R02',1,3]], [],
    [['R05',0,3],['R07',3,4]], [['R06',0,2]], [['R07',3,2]],
    [['R04',1,3]], [], [['R02',0,2]], [['R01',1,4]]
  ];
  var SAMPLE_OFFLINE_RATES = [4,3,5,10,10.01,12,2,0,6,1];
  function sampleFacts(vehicle, start, end, cutoff) {
    var index = vehicleLedger.indexOf(vehicle), ym = start.slice(0, 7);
    return (SAMPLE_PROFILES[index] || []).map(function (f, n) {
      return { id: 'DEMO-' + ym + '-' + pad(index + 1) + '-' + n, code: f[0], ruleIndex: f[1], occurredAt: ym + '-' + pad(f[2]) + ' 10:00:00' };
    }).filter(function (f) { return f.occurredAt >= start + ' 00:00:00' && f.occurredAt <= end + ' 23:59:59' && f.occurredAt <= cutoff; });
  }
  function sampleEnterpriseFacts(enterprise, start, end, cutoff) {
    var day = start.slice(0, 7) + '-03 11:00:00';
    if (day < start + ' 00:00:00' || day > end + ' 23:59:59' || day > cutoff) return [];
    var facts = enterprise === 'A公司' ? [['R03',0],['R08',0]] : (enterprise === 'Q公司' ? [['R09',1]] : []);
    return facts.map(function (f, n) { return { id: 'DEMO-ENT-' + enterprise + '-' + start.slice(0, 7) + '-' + n, code: f[0], ruleIndex: f[1], occurredAt: day }; });
  }
  function itemsFromFacts(model, facts) {
    var seen = {}, items = [];
    facts.forEach(function (fact) {
      var key = fact.id + '|' + fact.code + '|' + fact.ruleIndex;
      if (seen[key]) return;
      seen[key] = true;
      var ind = findModelIndicator(model, fact.code), detail = ind && ind.rules[fact.ruleIndex];
      if (!detail || detail.enabled === false) return;
      items.push({ group: ind.group, code: ind.code, name: ind.name, caseName: detail.caseName,
        unit: detail.unit, count: 1, unitPoints: detail.points, deduct: detail.points,
        evidence: fact.id, occurredAt: fact.occurredAt, factId: fact.id });
    });
    return items;
  }
  function effectiveCap(ind) {
    return ind.stdScore == null ? ind.cap : Math.min(ind.cap == null ? ind.stdScore : ind.cap, ind.stdScore);
  }
  function computeVehicleEvaluation(vehicle, rule, start, end, cutoff) {
    var items = itemsFromFacts(rule.model, sampleFacts(vehicle, start, end, cutoff));
    var camera = findModelIndicator(rule.model, 'R07');
    var rate = SAMPLE_OFFLINE_RATES[vehicleLedger.indexOf(vehicle)];
    // 固定样例中的每天运营时段为 08:00~09:00；仅取周期与截止时间已覆盖的样例时段。
    var operatingMinutes = 0;
    for (var day = Number(start.slice(8)); day <= Number(end.slice(8)); day++) {
      var date = start.slice(0, 7) + '-' + pad(day);
      if (date > cutoff.slice(0, 10)) break;
      var mins = date < cutoff.slice(0, 10) ? 60 : Math.max(0, Math.min(60, Number(cutoff.slice(11, 13)) * 60 + Number(cutoff.slice(14, 16)) - 480));
      operatingMinutes += mins;
    }
    if (!operatingMinutes || !Number.isFinite(rate)) throw new Error(vehicle.vin + '：样例运营统计尚不可用，不能按零离线率计分');
    var tier = rate > 10 ? 2 : (rate > 5 ? 1 : (rate > 3 ? 0 : -1));
    if (camera && tier >= 0 && camera.rules[tier].enabled !== false) {
      var detail = camera.rules[tier];
      items.push({ group: camera.group, code: camera.code, name: camera.name, caseName: detail.caseName,
        unit: detail.unit, count: 1, unitPoints: detail.points, deduct: detail.points,
        evidence: 'DEMO-CAMERA-' + vehicle.vin + '-' + start + '~' + end + '；离线率 ' + rate + '%', occurredAt: cutoff, factId: 'CAMERA-' + vehicle.vin + '-' + start + '~' + end });
    }
    var results = rule.model.indicators.filter(function (ind) {
      return ind.dim === 'vehicle' && ind.mode === 'penalty' && ind.rules.some(function (r) { return r.enabled !== false; });
    }).map(function (ind) {
      var raw = items.filter(function (it) { return it.code === ind.code; }).reduce(function (sum, it) { return sum + it.deduct; }, 0);
      var cap = effectiveCap(ind), deduct = Math.min(raw, cap);
      return { code: ind.code, group: ind.group, name: ind.name, stdScore: ind.stdScore, cap: cap, raw: round2(raw), deduct: round2(deduct), score: round2(Math.max(ind.stdScore - deduct, 0)) };
    });
    var groups = ['G2','G3','G4'].map(function (g) {
      var inds = results.filter(function (x) { return x.group === g; });
      return { code: g, name: groupName(g), weight: rule.model.groupScores[g],
        score: round2(inds.reduce(function (s,x) { return s + x.stdScore; },0)),
        deduct: round2(inds.reduce(function (s,x) { return s + x.deduct; },0)),
        earned: round2(inds.reduce(function (s,x) { return s + x.score; },0)) };
    });
    var participating = round2(results.reduce(function (s,x) { return s + x.stdScore; },0));
    var earned = results.reduce(function (s,x) { return s + x.score; },0);
    var score = participating ? round1(earned / participating * 100) : 0;
    return { score: score, level: levelFromScore(score, rule.model.levels), testDuration: (operatingMinutes / 60).toFixed(1) + 'h（演示）',
      groups: groups, indicatorResults: results, items: items, participatingScore: participating,
      cameraStatistics: { rate: rate, expectedMinutes: operatingMinutes, offlineMinutes: operatingMinutes * rate / 100 }, bonus: 0 };
  }
  function reportMetadata(rule, start, end, genType, note, genTime) {
    var per = periodInfo(start, end), snapshot = deepClone(rule.model);
    Object.assign(snapshot, { ruleId: rule.id, ruleName: rule.name, version: rule.version, vehicleType: rule.vehicleType,
      effectiveStart: rule.effectiveStart, effectiveEnd: rule.effectiveEnd, manuallyDisabled: rule.manuallyDisabled,
      schedule: rule.schedule, bonusCalculated: false });
    return { reportId: nextReportId(genTime), generationOrder: ++generationOrder,
      ruleId: rule.id, ruleName: rule.name, ruleVersion: rule.version, period: per.label, periodKey: per.key,
      periodStart: start, periodEnd: end, dataCutoff: dataCutoff(end, genTime),
      genType: genType, genTime: genTime, note: note || '', operator: '原型演示用户', dataMode: '演示数据（未接入上游业务）',
      ruleSnapshot: snapshot, isLatest: false };
  }
  function buildVehicleReport(vehicle, rule, start, end, genType, note, salt, genTimeOverride) {
    var time = genTimeOverride || nowStr(), cutoff = dataCutoff(end, time);
    var result = computeVehicleEvaluation(vehicle, rule, start, end, cutoff);
    return Object.assign(reportMetadata(rule, start, end, genType, note, time), result, {
      vin: vehicle.vin, plate: vehicle.plate, enterprise: vehicle.enterprise, vehicleType: vehicle.type, vehicleStatus: vehicle.status });
  }
  function latestVehicleReport(vin, rule, start, end, cutoff) {
    return vehicleReports.filter(function (r) { return r.vin === vin && r.ruleId === rule.id && r.ruleVersion === rule.version &&
      r.periodStart === start && r.periodEnd === end && r.dataCutoff === cutoff; }).sort(cmpGenDesc)[0] || null;
  }
  function buildEnterpriseReport(enterprise, rule, start, end, genType, note, salt, genTimeOverride) {
    var time = genTimeOverride || nowStr(), cutoff = dataCutoff(end, time);
    var enterpriseVehicles = vehicleLedger.filter(function (v) { return v.enterprise === enterprise && matchesRule(v, rule); });
    if (!enterpriseVehicles.length) throw new Error('企业在本规则范围内无匹配车辆');
    var vrList = enterpriseVehicles.map(function (v) {
      var report = latestVehicleReport(v.vin, rule, start, end, cutoff);
      return { vehicle: v, result: report || computeVehicleEvaluation(v, rule, start, end, cutoff), reportId: report ? report.reportId : null };
    });
    var vehicleAgg = {};
    vrList.forEach(function (entry) {
      var counted = {};
      entry.result.items.forEach(function (it) {
        var agg = vehicleAgg[it.code] || (vehicleAgg[it.code] = { code: it.code, name: it.name, group: it.group, vehicles: 0, count: 0, deduct: 0, evidence: [] });
        agg.count += it.count; agg.evidence.push(it.evidence);
        if (!counted[it.code]) { agg.vehicles++; counted[it.code] = true; }
      });
      entry.result.indicatorResults.forEach(function (ir) { if (vehicleAgg[ir.code]) vehicleAgg[ir.code].deduct = round2(vehicleAgg[ir.code].deduct + ir.deduct); });
    });
    var vehicleRows = Object.keys(vehicleAgg).map(function (k) { return vehicleAgg[k]; });
    var enterpriseItems = itemsFromFacts(rule.model, sampleEnterpriseFacts(enterprise, start, end, cutoff));
    var entResults = rule.model.indicators.filter(function (ind) { return ind.dim === 'enterprise' && ind.mode === 'penalty'; }).map(function (ind) {
      var raw = enterpriseItems.filter(function (it) { return it.code === ind.code; }).reduce(function (s,it) { return s + it.deduct; },0);
      return { code: ind.code, group: ind.group, name: ind.name, raw: round2(raw), cap: effectiveCap(ind), deduct: round2(Math.min(raw, effectiveCap(ind))) };
    });
    var groups = GROUPS.map(function (g) {
      var weight = rule.model.groupScores[g.code];
      var entD = entResults.filter(function (x) { return x.group === g.code; }).reduce(function (s,x) { return s + x.deduct; },0);
      var vehD = vehicleRows.filter(function (x) { return x.group === g.code; }).reduce(function (s,x) { return s + x.deduct; },0);
      var total = entD + vehD, deduct = Math.min(total, weight);
      return { code: g.code, name: g.name, weight: weight, enterpriseDeduct: round2(entD), vehicleDeduct: round2(vehD),
        deduct: round2(deduct), earned: round2(Math.max(weight - deduct,0)), capped: total > weight };
    });
    var base = groups.reduce(function (s,g) { return s + g.earned; },0), score = Math.min(Math.max(round1(base),1),100);
    var vehicles = vrList.map(function (entry) {
      var v = entry.vehicle, result = deepClone(entry.result);
      return { vin: v.vin, plate: v.plate, type: v.type, status: v.status, testDuration: result.testDuration,
        score: result.score, evaluated: true, ruleId: rule.id, ruleVersion: rule.version,
        reportId: entry.reportId, source: entry.reportId ? '引用车辆报告 ' + entry.reportId : '直接计算（未生成车辆报告）', result: result };
    });
    var normalScores = vehicles.filter(function (v) { return v.status === '正常'; }).map(function (v) { return v.score; });
    return Object.assign(reportMetadata(rule, start, end, genType, note, time), {
      name: enterprise, enterpriseId: 'DEMO-ENT-' + enterprise, score: score, baseScore: round2(base), level: levelFromScore(score,rule.model.levels),
      normalCnt: vehicles.filter(function (v) { return v.status === '正常'; }).length,
      faultCnt: vehicles.filter(function (v) { return v.status === '故障'; }).length,
      offlineCnt: vehicles.filter(function (v) { return v.status === '离线'; }).length,
      avgNormal: normalScores.length ? round1(normalScores.reduce(function (s,x) { return s+x; },0)/normalScores.length) : null,
      groups: groups, enterpriseItems: enterpriseItems, enterpriseResults: entResults, vehicleItems: vehicleRows,
      bonusItems: [], bonus: 0, bonusCalculated: false, vehicles: vehicles, rank: null });
  }
`);
replace("return r.vin + '|' + r.periodKey;", "return r.vin + '|' + r.ruleId + '|' + r.periodStart + '|' + r.periodEnd;");
replace("return r.name + '|' + r.periodKey;", "return r.name + '|' + r.ruleId + '|' + r.periodStart + '|' + r.periodEnd;");
section('  function recalcEnterpriseRanks()', '  // ===== Tab 切换', `
  function recalcEnterpriseRanks() {
    enterpriseReports.forEach(function (r) { r.rank = null; r.rankPending = false; });
    var groups = {};
    enterpriseReports.filter(function (r) { return r.isLatest; }).forEach(function (r) {
      var key = r.ruleId + '|' + r.periodStart + '|' + r.periodEnd;
      (groups[key] = groups[key] || []).push(r);
    });
    Object.keys(groups).forEach(function (key) {
      var list = groups[key].sort(function (a,b) { return b.score-a.score; });
      list.forEach(function (r,index) {
        // 同分名次口径尚未确认，不擅自以数组顺序分配名次。
        r.rankPending = list.some(function (x) { return x !== r && x.score === r.score; });
        r.rank = r.rankPending ? null : index + 1;
      });
    });
  }
  function generateSampleData() {
    rulesData.filter(function (r) { return r.effectiveEnd < todayStr(); }).forEach(function (rule) {
      var start = rule.effectiveStart, end = rule.effectiveEnd, generated = nextMonth(start.slice(0,7)) + '-01 02:00:00';
      vehicleLedger.filter(function (v) { return matchesRule(v,rule); }).forEach(function (v) {
        vehicleReports.push(buildVehicleReport(v,rule,start,end,'定期生成','月初评估上月（演示）',0,generated));
      });
      enterpriseNames.filter(function (e) { return vehicleLedger.some(function (v) { return v.enterprise === e && matchesRule(v,rule); }); }).forEach(function (e) {
        enterpriseReports.push(buildEnterpriseReport(e,rule,start,end,'定期生成','月初评估上月（演示）',0,generated));
      });
    });
    var rule = findRule('RUL-003');
    vehicleReports.push(buildVehicleReport(vehicleLedger[0],rule,rule.effectiveStart,rule.effectiveEnd,'手动创建','复评示例：仅替代同规则同周期结果',0,'2026-12-02 10:00:00'));
    refreshLatestFlags(); recalcEnterpriseRanks();
  }
`);
replace("copy.manuallyDisabled = false;", "copy.manuallyDisabled = true;");
section('  function generateNow(', '  // ===== 规则新建/编辑表单', `
  function generateNow(id) {
    var rule = findRule(id);
    if (!rule || ruleStatus(rule) !== '生效中') { alert('仅生效中的规则可以立即生成'); return; }
    var vehicles = vehicleLedger.filter(function (v) { return matchesRule(v, rule); });
    if (!vehicles.length) { alert('该规则适用对象下暂无车辆'); return; }
    var time = nowStr(), start = rule.effectiveStart, end = rule.effectiveEnd;
    if (!confirm('将按 ' + rule.name + ' 生成 ' + vehicles.length + ' 份车辆报告。评估周期：' + start + ' ~ ' + end + '，数据截至 ' + dataCutoff(end,time) + '。是否继续？')) return;
    var made = 0, failures = [];
    vehicles.forEach(function (v) {
      try { vehicleReports.push(buildVehicleReport(v,rule,start,end,'手动创建','按规则立即生成',0,time)); made++; }
      catch (e) { failures.push(v.vin + '：' + e.message); }
    });
    refreshLatestFlags(); recalcEnterpriseRanks();
    UI.vehicle.page = 1; UI.reports.page = 1;
    renderVehicle(); renderEnterprise(); renderReports();
    alert('目标 ' + vehicles.length + ' 辆，成功 ' + made + ' 份，失败 ' + failures.length + ' 份' + (failures.length ? '；' + failures.join('；') : '。企业报告按原快照保留。'));
  }
`);

fs.writeFileSync(target, source);
