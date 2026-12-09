/* 测试评价管理 v2：按 2026-12-04 确认口径实现
 * - 企业级指标不参与车辆计算
 * - 扣分细则随评估规则生成完整版本快照
 * - 按对象、规则与起止日期标记周期有效；对象最新为独立查询
 * - 手动生成支持多选/全选车辆或企业
 * - 企业报告按企业级指标 + 关联车辆指标汇总
 * - 报告编号统一 RPT + 年月 + 序号
 * - 评估周期月度
 */
(function () {
  'use strict';

  if (!window.indicators || !window.indicators.length) {
    console.error('[evaluation-v2] 指标库模板未加载');
    return;
  }

  window.PAGE_ID = 'evaluation';

  var TEMPLATE = window.indicators;
  var savedTemplate = JSON.parse(JSON.stringify(TEMPLATE));
  var templateVersion = 1;
  var GROUPS = [
    { code: 'G2', name: '运行合规', weight: 35 },
    { code: 'G3', name: '交通安全', weight: 30 },
    { code: 'G4', name: '数据质量', weight: 20 },
    { code: 'G5', name: '应急与协同', weight: 15 }
  ];
  var BONUS_GROUP = { code: 'G6', name: '加分项', cap: 10 };

  var UI = {
    vehicle: { page: 1, pageSize: 10, pager: null, keyword: '', enterprise: '', ruleId: '', level: '', genType: '', periodStart: '', periodEnd: '', latestOnly: false },
    enterprise: { page: 1, pageSize: 10, pager: null, keyword: '', ruleId: '', level: '', genType: '', periodStart: '', periodEnd: '', latestOnly: false },
    reports: { page: 1, pageSize: 10, pager: null, type: '', keyword: '', ruleId: '', dateStart: '', dateEnd: '', latestOnly: false, selected: {} }
  };

  var charts = {};
  var ruleDraft = null;
  var ruleCollapsedGroups = {};
  var reportSeq = {};
  var generationOrder = 0;

  // ===== 基础工具 =====
  function $(id) { return document.getElementById(id); }
  function pad(n, len) { n = String(n); while (n.length < (len || 2)) n = '0' + n; return n; }
  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function round1(n) { return Math.round(n * 10) / 10; }
  function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
  function cents(n) { return Math.round(n * 100); }
  function validNumber(n) { return typeof n === 'number' && Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 0.000001; }
  function readNumber(value) { return String(value).trim() === '' ? NaN : Number(value); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function todayStr() {
    return nowStr().slice(0, 10);
  }
  function nowStr() {
    var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    var p = {}; parts.forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second;
  }
  function nextMonth(ym) { var d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function dataCutoff(end, generationTime) { return end < generationTime.slice(0, 10) ? end + ' 23:59:59' : generationTime; }
  function matchesRule(vehicle, rule) { return rule.vehicleType === '全部车辆' || vehicle.type === rule.vehicleType; }
  function eligibleRule(rule) { return !rule.manuallyDisabled && rule.effectiveStart <= todayStr(); }
  function generationError(rule, start, end) {
    if (!rule || !eligibleRule(rule)) return '请选择未停用且已开始生效的规则；已过期规则可用于历史补报';
    if (!start || !end) return '请填写评估开始和结束时间';
    if (start > end) return '评估开始时间不得晚于结束时间';
    if (start > todayStr()) return '不能生成尚未开始的未来周期报告';
    if (start.slice(0, 7) !== end.slice(0, 7)) return '评估周期不得跨自然月';
    if (start < rule.effectiveStart || end > rule.effectiveEnd) return '评估周期必须在规则生效范围 ' + rule.effectiveStart + ' ~ ' + rule.effectiveEnd + ' 内';
    return null;
  }
  function lastDayOfMonth(ym) {
    var y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(5, 7), 10);
    return y + '-' + pad(m) + '-' + pad(new Date(y, m, 0).getDate());
  }
  function groupName(code) {
    for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i].code === code) return GROUPS[i].name;
    return code === 'G6' ? BONUS_GROUP.name : code;
  }
  function periodInfo(start, end) {
    if (!start || !end) return { key: start || '', label: '自定义周期', start: start || '', end: end || '' };
    var ym = start.slice(0, 7);
    if (start === ym + '-01' && end === lastDayOfMonth(ym) && start.slice(0, 7) === end.slice(0, 7)) {
      return { key: ym, label: ym.slice(0, 4) + '年' + (parseInt(ym.slice(5, 7), 10)) + '月', start: start, end: end };
    }
    return { key: start + '~' + end, label: '自定义周期', start: start, end: end };
  }
  function cmpGenDesc(a, b) { return a.genTime < b.genTime ? 1 : (a.genTime > b.genTime ? -1 : (b.generationOrder || 0) - (a.generationOrder || 0)); }
  function cmpPeriodDesc(a, b) {
    if (a.periodEnd !== b.periodEnd) return a.periodEnd < b.periodEnd ? 1 : -1;
    return cmpGenDesc(a, b);
  }
  function clampPage(st, total) {
    var pages = Math.ceil(total / st.pageSize) || 1;
    if (st.page > pages) st.page = pages;
    if (st.page < 1) st.page = 1;
  }
  function mountPager(key, containerId, total, renderFn) {
    var st = UI[key];
    if (st.pager) { try { st.pager.destroy(); } catch (e) {} st.pager = null; }
    var el = $(containerId);
    if (!el || typeof window.Pagination !== 'function') return;
    var pager = new window.Pagination({
      container: containerId,
      pageSize: st.pageSize,
      pageSizeOptions: [10, 20, 50, 100],
      onPageChange: function (page) { st.page = page; renderFn(); },
      onPageSizeChange: function (size) { st.pageSize = size; st.page = 1; renderFn(); }
    });
    pager._currentPage = st.page;
    pager.setTotal(total);
    st.page = pager.getCurrentPage();
    st.pager = pager;
  }
  function initChart(id) {
    var dom = $(id);
    if (!dom || typeof window.echarts === 'undefined') return null;
    if (charts[id] && !charts[id].isDisposed()) charts[id].dispose();
    var c = window.echarts.init(dom);
    charts[id] = c;
    return c;
  }
  function resizeCharts() {
    Object.keys(charts).forEach(function (k) {
      if (charts[k] && !charts[k].isDisposed()) charts[k].resize();
    });
  }
  window.addEventListener('resize', function () {
    clearTimeout(window._evalResizeTimer);
    window._evalResizeTimer = setTimeout(resizeCharts, 200);
  });

  // ===== 指标模板与规则计分模型 =====
  function cloneIndicators() {
    return savedTemplate.map(function (i) {
      return {
        code: i.code, group: i.group, name: i.name, dim: i.dim, mode: i.mode,
        stdScore: i.stdScore == null ? null : i.stdScore,
        cap: i.cap == null ? null : i.cap,
        rules: (i.rules || []).map(function (r) {
          return { caseName: r.caseName, unit: r.unit, points: r.points, enabled: r.enabled !== false };
        })
      };
    });
  }
  function defaultModel() {
    return {
      groupScores: { G2: 35, G3: 30, G4: 20, G5: 15 },
      templateVersion: 'T' + templateVersion, bonusCalculated: false,
      indicators: cloneIndicators(),
      bonusCap: 10,
      levels: { excellent: 90, good: 75, pass: 60 }
    };
  }
  function findModelIndicator(model, code) {
    for (var i = 0; i < model.indicators.length; i++) if (model.indicators[i].code === code) return model.indicators[i];
    return null;
  }
  function indicatorsOfGroup(model, group) {
    return model.indicators.filter(function (i) { return i.group === group; });
  }
  function groupStdSum(model, group) {
    return round2(indicatorsOfGroup(model, group).reduce(function (s, i) { return s + (i.stdScore || 0); }, 0));
  }
  function balanceInfo(sum, target) {
    var raw = sum - target;
    if (Number.isFinite(raw) && cents(sum) === cents(target)) return { cls: 'ok', text: '已配平' };
    var diff = Math.round(Math.abs(raw) * 100) / 100;
    return { cls: 'bad', text: (raw > 0 ? '多 ' : '差 ') + diff + ' 分' };
  }
  function groupRuleSummary(model, group) {
    var inds = indicatorsOfGroup(model, group);
    var rules = 0;
    inds.forEach(function (ind) {
      rules += (ind.rules || []).filter(function (r) { return r.enabled !== false; }).length;
    });
    return { indicators: inds.length, rules: rules };
  }
  function levelFromScore(score, levels) {
    var lv = levels || { excellent: 90, good: 75, pass: 60 };
    if (score >= lv.excellent) return '优秀';
    if (score >= lv.good) return '良好';
    if (score >= lv.pass) return '合格';
    return '不合格';
  }
  function levelTag(lv) {
    var m = { '优秀': 'ant-tag-success', '良好': 'ant-tag-processing', '合格': 'ant-tag-warning', '不合格': 'ant-tag-error' };
    return '<span class="ant-tag ' + (m[lv] || 'ant-tag-default') + '">' + lv + '</span>';
  }
  function levelRows(levels) {
    var ex = levels.excellent, go = levels.good, pa = levels.pass;
    return [
      { range: '≥' + ex, level: '优秀', desc: '各项指标表现优异，无重大违规，可作为标杆示范' },
      { range: go + ' ≤ S < ' + ex, level: '良好', desc: '按最终得分及本报告阈值判为良好' },
      { range: pa + ' ≤ S < ' + go, level: '合格', desc: '按最终得分及本报告阈值判为合格' },
      { range: 'S < ' + pa, level: '不合格', desc: '作为重点关注参考，不自动触发业务暂停或资格终止' }
    ];
  }
  function scoreColor(score, levels) {
    if (score >= levels.excellent) return '#52c41a';
    if (score >= levels.good) return '#1677ff';
    if (score >= levels.pass) return '#fa8c16';
    return '#f5222d';
  }

  // ===== 评估规则（月度） =====
  var rulesData = [];
  function makeRule(id, type, ym, version) {
    var y = parseInt(ym.slice(0, 4), 10), m = parseInt(ym.slice(5, 7), 10);
    return {
      id: id,
      name: y + '年' + m + '月' + type + '评估规则',
      vehicleType: type,
      periodType: '月度',
      effectiveStart: ym + '-01',
      effectiveEnd: lastDayOfMonth(ym),
      schedule: '每月1日 02:00 生成上月报告（北京时间）',
      version: version,
      manuallyDisabled: false,
      model: defaultModel(),
      versions: []
    };
  }
  (function buildRules() {
    var specs = [
      ['测试车辆', '2026-09', 'V1.0'],
      ['测试车辆', '2026-10', 'V1.0'],
      ['测试车辆', '2026-11', 'V1.1'],
      ['测试车辆', '2026-12', 'V1.2'],
      ['示范应用车辆', '2026-10', 'V1.0'],
      ['示范应用车辆', '2026-11', 'V1.0'],
      ['示范应用车辆', '2026-12', 'V1.1'],
      ['商业化试点车辆', '2026-10', 'V1.0'],
      ['商业化试点车辆', '2026-11', 'V1.0'],
      ['商业化试点车辆', '2026-12', 'V1.0'],
      ['全部车辆', '2026-11', 'V1.0'],
      ['全部车辆', '2026-12', 'V1.0']
    ];
    specs.forEach(function (s, idx) {
      rulesData.push(makeRule('RUL-' + pad(idx + 1, 3), s[0], s[1], s[2]));
    });
  })();
  function ruleStatus(r) {
    if (r.manuallyDisabled) return '已停用';
    var t = todayStr();
    if (t < r.effectiveStart) return '未生效';
    if (t > r.effectiveEnd) return '已过期';
    return '生效中';
  }
  function ruleStatusTag(r) {
    var st = ruleStatus(r);
    var cls = st === '生效中' ? 'ant-tag-success' : (st === '已停用' ? 'ant-tag-error' : (st === '未生效' ? 'ant-tag-processing' : 'ant-tag-default'));
    return '<span class="ant-tag ' + cls + '">' + st + '</span>';
  }
  function findRule(id) {
    for (var i = 0; i < rulesData.length; i++) if (rulesData[i].id === id) return rulesData[i];
    return null;
  }
  function findRuleByTypeMonth(type, ym) {
    for (var i = 0; i < rulesData.length; i++) {
      var r = rulesData[i];
      if (r.vehicleType === type && r.effectiveStart.slice(0, 7) === ym) return r;
    }
    return null;
  }
  function nextRuleId() {
    var max = 0;
    rulesData.forEach(function (r) {
      var n = parseInt(r.id.replace(/[^0-9]/g, ''), 10) || 0;
      if (n > max) max = n;
    });
    return 'RUL-' + pad(max + 1, 3);
  }

  // ===== 企业车辆台账 =====
  var vehicleLedger = [
    { vin: 'LSVAA4189N2000001', plate: '鄂F·A1234', enterprise: 'A公司', type: '测试车辆', status: '正常' },
    { vin: 'LSVAA4189N2000002', plate: '鄂F·B5678', enterprise: 'A公司', type: '示范应用车辆', status: '正常' },
    { vin: 'LSVAA4189N2000003', plate: '鄂F·C3456', enterprise: 'Q公司', type: '测试车辆', status: '正常' },
    { vin: 'LSVAA4189N2000004', plate: '鄂F·D7890', enterprise: 'Q公司', type: '示范应用车辆', status: '故障' },
    { vin: 'LSVAA4189N2000005', plate: '鄂F·E9012', enterprise: 'R公司', type: '测试车辆', status: '正常' },
    { vin: 'LSVAA4189N2000006', plate: '鄂F·F4567', enterprise: 'B公司', type: '商业化试点车辆', status: '离线' },
    { vin: 'LSVAA4189N2000007', plate: '鄂F·G8901', enterprise: 'C公司', type: '测试车辆', status: '正常' },
    { vin: 'LSVAA4189N2000008', plate: '鄂F·H2345', enterprise: 'I公司', type: '测试车辆', status: '正常' },
    { vin: 'LSVAA4189N2000009', plate: '鄂F·I6789', enterprise: 'J公司', type: '示范应用车辆', status: '正常' },
    { vin: 'LSVAA4189N2000010', plate: '鄂F·J0123', enterprise: 'P公司', type: '商业化试点车辆', status: '正常' }
  ];
  var enterpriseNames = [];
  vehicleLedger.forEach(function (v) {
    if (enterpriseNames.indexOf(v.enterprise) < 0) enterpriseNames.push(v.enterprise);
  });

  // ===== 报告数据与生成 =====
  var vehicleReports = [];
  var enterpriseReports = [];

  function nextReportId(genTime) {
    var ym = genTime.slice(0, 7).replace('-', '');
    reportSeq[ym] = (reportSeq[ym] || 0) + 1;
    return 'RPT' + ym + pad(reportSeq[ym], 3);
  }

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
  function refreshLatestFlags() {
    function apply(list, keyFn) {
      var map = {};
      list.forEach(function (r) {
        var k = keyFn(r);
        if (!map[k] || cmpGenDesc(r, map[k]) <= 0) map[k] = r;
      });
      list.forEach(function (r) { r.isLatest = map[keyFn(r)] === r; });
    }
    apply(vehicleReports, function (r) { return r.vin + '|' + r.ruleId + '|' + r.periodStart + '|' + r.periodEnd; });
    apply(enterpriseReports, function (r) { return r.name + '|' + r.ruleId + '|' + r.periodStart + '|' + r.periodEnd; });
  }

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
  // ===== Tab 切换 =====
  function switchTab(el, tabId) {
    document.querySelectorAll('.ant-tab').forEach(function (t) { t.classList.remove('active'); });
    el.classList.add('active');
    ['tab-params', 'tab-rules', 'tab-vehicle', 'tab-enterprise', 'tab-reports'].forEach(function (id) {
      var node = $(id);
      if (node) node.style.display = id === tabId ? '' : 'none';
    });
    setTimeout(resizeCharts, 150);
  }

  // ===== 评估参数配置（指标库模板） =====
  function modeLabel(m) { return { bool: '布尔达标', linear: '线性比例', penalty: '累计扣分', bonus: '加分（本期暂不计算）' }[m] || m; }
  function renderParams() {
    var totalRules = 0, enabledRules = 0, covered = 0, allDisabled = 0;
    TEMPLATE.forEach(function (i) {
      var en = (i.rules || []).filter(function (r) { return r.enabled !== false; }).length;
      totalRules += (i.rules || []).length;
      enabledRules += en;
      if ((i.rules || []).length) { if (en > 0) covered++; else allDisabled++; }
    });
    var html = '<div class="card"><div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">指标库模板 · 已保存 T' + templateVersion + '</h4><button class="ant-btn ant-btn-sm" onclick="gotoRules()">去评估规则配置设置分值 →</button></div>';
    html += '<div class="summary-strip mb-3"><span>启用细则 <b>' + enabledRules + '</b> / ' + totalRules + '</span><span>覆盖指标 <b>' + covered + '</b> / ' + TEMPLATE.length + '</span><span>全部停用指标 <b>' + allDisabled + '</b> 个</span></div>';
    html += '<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>指标编码</th><th>指标名称</th><th>计分方式</th><th class="col-penalty">扣分/加分细则（启停）</th><th style="white-space:nowrap">扣分归属</th><th>细则状态</th></tr></thead><tbody>';
    ['G2', 'G3', 'G4', 'G5', 'G6'].forEach(function (gc) {
      var list = TEMPLATE.filter(function (i) { return i.group === gc; });
      if (!list.length) return;
      html += '<tr class="group-row"><td colspan="6">' + groupName(gc) + '（' + gc + '）' + (gc === 'G6' ? ' · 加分项' : '') + '</td></tr>';
      list.forEach(function (i) {
        var en = (i.rules || []).filter(function (r) { return r.enabled !== false; }).length;
        var total = (i.rules || []).length;
        var statusTag = en === 0 ? '<span class="ant-tag ant-tag-error">全部停用</span>' : (en === total ? '<span class="ant-tag ant-tag-success">启用 ' + en + '/' + total + '</span>' : '<span class="ant-tag ant-tag-processing">启用 ' + en + '/' + total + '</span>');
        var dimText = i.dim === 'vehicle' ? '车辆+企业' : '仅企业';
        var dimTitle = i.dim === 'vehicle' ? '扣分计入车辆评估，并汇总计入企业评估' : '扣分仅计入企业评估，完全不参与车辆计算';
        var rulesHtml = (i.rules || []).length ? i.rules.map(function (r, idx) {
          return '<div class="pl-item' + (r.enabled === false ? ' is-disabled' : '') + '"><span class="pl-case">' + esc(r.caseName) + '（' + r.unit + '）</span><span class="pl-right"><label class="toggle-switch toggle-sm"><input type="checkbox" ' + (r.enabled !== false ? 'checked' : '') + ' onchange="toggleRule(\'' + i.code + '\',' + idx + ',this.checked)"><span class="toggle-slider"></span></label></span></div>';
        }).join('') : '<span class="text-[#00000040]">按指标规则计分</span>';
        html += '<tr><td>' + i.code + '</td><td class="font-medium">' + esc(i.name) + '</td><td>' + modeLabel(i.mode) + '</td><td class="col-penalty"><div class="penalty-list">' + rulesHtml + '</div></td><td style="white-space:nowrap"><span title="' + dimTitle + '">' + dimText + '</span></td><td>' + statusTag + '</td></tr>';
      });
    });
    html += '</tbody></table></div></div>';
    html += '<div class="params-save-bar"><button class="ant-btn ant-btn-primary" onclick="saveParams()">保存启停配置</button></div>';
    html += '</div>';
    $('tab-params').innerHTML = html;
  }
  function toggleRule(code, idx, checked) {
    var ind = null;
    TEMPLATE.forEach(function (i) { if (i.code === code) ind = i; });
    if (!ind || !ind.rules[idx]) return;
    ind.rules[idx].enabled = checked;
    var enabledCnt = ind.rules.filter(function (r) { return r.enabled !== false; }).length;
    renderParams();
    if (enabledCnt === 0) alert('该指标全部细则已停用，保存并应用于规则后：车辆分子、分母同时排除此指标；企业不产生该指标扣分，基础满分仍为 100。');
  }
  function saveParams() {
    savedTemplate = deepClone(TEMPLATE);
    templateVersion++;
    renderParams();
    alert('细则启停配置已保存。启用结果决定评估规则中可设置分值的细则范围；模板变更仅影响之后新建或主动同步模板的评估规则，不回溯已有规则和历史报告。');
  }
  function gotoRules() {
    var tabs = document.querySelectorAll('.ant-tab');
    if (tabs[1]) switchTab(tabs[1], 'tab-rules');
  }
  // ===== 评估规则配置 =====
  function renderRules() {
    var html = '<div class="card"><div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">规则列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openNewRuleModal()">+ 新建规则</button></div>';
    html += '<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>规则编号</th><th>规则名称</th><th>适用对象</th><th>周期</th><th>生效时间</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>';
    rulesData.forEach(function (r) {
      var canGen = ruleStatus(r) === '生效中';
      html += '<tr><td>' + r.id + '</td><td class="font-medium">' + esc(r.name) + '</td><td>' + r.vehicleType + '</td><td>' + r.periodType + '</td><td class="text-xs">' + r.effectiveStart + ' ~ ' + r.effectiveEnd + '</td><td>' + r.version + '</td><td>' + ruleStatusTag(r) + '</td><td><div class="flex gap-1 flex-wrap"><button class="ant-btn-link" onclick="openRuleDetail(\'' + r.id + '\')">查看配置</button><button class="ant-btn-link" onclick="openEditRuleModal(\'' + r.id + '\')">编辑</button><button class="ant-btn-link" onclick="openVersionHistory(\'' + r.id + '\')">版本历史</button><button class="ant-btn-link" onclick="copyRule(\'' + r.id + '\')">复制</button>' + (canGen ? '<button class="ant-btn-link" onclick="generateNow(\'' + r.id + '\')">立即生成</button>' : '<span class="text-xs text-[#00000040]">立即生成</span>') + '</div></td></tr>';
    });
    html += '</tbody></table></div></div></div>';
    $('tab-rules').innerHTML = html;
  }
  function modelSummaryHtml(model) {
    var totalWeight = GROUPS.reduce(function (s, g) { return s + (model.groupScores[g.code] || 0); }, 0);
    var html = '<div class="ant-table-wrapper rf-summary-wrap"><table class="ant-table mb-3 rf-model-table"><thead><tr><th style="width:170px">一级分组</th><th>指标 / 扣分与加分情形</th><th style="width:64px">单位</th><th style="width:110px">分值</th><th style="width:210px">封顶 / 组内合计</th><th style="width:120px">单次分值</th></tr></thead><tbody>';
    GROUPS.forEach(function (g) {
      var sum = groupStdSum(model, g.code);
      var weight = model.groupScores[g.code] || 0;
      var bal = balanceInfo(sum, weight);
      html += '<tr class="group-row rf-group-row" data-group="' + g.code + '"><td><span class="rf-code-badge rf-code-group">' + g.code + '</span><span>' + g.name + '</span></td><td></td><td></td><td class="text-right">' + weight + '</td><td><div class="rf-balance-line"><span>' + sum + '</span><span class="text-[#00000040]">/</span><span>' + weight + '</span><span class="rf-balance-tag ' + bal.cls + '">' + bal.text + '</span></div><div class="text-[11px] text-[#00000040]">组内合计 / 分组分值</div></td><td></td></tr>';
      indicatorsOfGroup(model, g.code).forEach(function (ind) {
        var all = ind.rules || [];
        var enabled = all.filter(function (r) { return r.enabled !== false; });
        html += '<tr class="rf-ind-row"><td></td><td><span class="rf-code-badge">' + ind.code + '</span><span class="font-medium text-[#000000d9]">' + esc(ind.name) + '</span><span class="rf-node-meta">可用细则 ' + enabled.length + '/' + all.length + '</span></td><td></td><td class="text-right">' + (ind.stdScore == null ? '' : ind.stdScore) + '</td><td>' + (ind.cap == null ? '<span class="text-[#00000040]">按标准分值</span>' : ind.cap) + '</td><td></td></tr>';
        if (!enabled.length) {
          html += '<tr class="rf-empty-row"><td></td><td colspan="5" style="padding-left:52px">暂无启用细则</td></tr>';
        } else {
          enabled.forEach(function (r) {
            html += '<tr class="rf-rule-row"><td></td><td><div class="rf-node-rule"><span class="rf-tree">└</span><span>' + esc(r.caseName) + '</span></div></td><td class="text-xs">' + r.unit + '</td><td></td><td></td><td class="text-right"><div class="rf-point-wrap justify-end"><span class="rf-point-deduct">−' + r.points + '</span><span class="rf-point-unit">分</span></div></td></tr>';
          });
        }
      });
    });
    html += '<tr class="group-row rf-group-row" data-group="G6"><td><span class="rf-code-badge rf-code-group">G6</span><span>加分项</span></td><td></td><td></td><td class="text-right">' + model.bonusCap + '</td><td><span class="rf-node-meta" style="margin-left:0">本期暂不计算</span></td><td></td></tr>';
    indicatorsOfGroup(model, 'G6').forEach(function (ind) {
      var all = ind.rules || [];
      var enabled = all.filter(function (r) { return r.enabled !== false; });
      html += '<tr class="rf-ind-row"><td></td><td><span class="rf-code-badge">' + ind.code + '</span><span class="font-medium text-[#000000d9]">' + esc(ind.name) + '</span><span class="rf-node-meta">可用细则 ' + enabled.length + '/' + all.length + '</span></td><td></td><td></td><td>' + (ind.cap == null ? '<span class="text-[#00000040]">按标准分值</span>' : ind.cap) + '</td><td></td></tr>';
      if (!enabled.length) {
        html += '<tr class="rf-empty-row"><td></td><td colspan="5" style="padding-left:52px">暂无启用细则</td></tr>';
      } else {
        enabled.forEach(function (r) {
          html += '<tr class="rf-rule-row"><td></td><td><div class="rf-node-rule"><span class="rf-tree">└</span><span>' + esc(r.caseName) + '</span></div></td><td class="text-xs">' + r.unit + '</td><td></td><td></td><td class="text-right"><div class="rf-point-wrap justify-end"><span class="rf-point-bonus">+' + r.points + '</span><span class="rf-point-unit">分</span></div></td></tr>';
        });
      }
    });
    html += '</tbody></table></div>';
    html += '<p class="text-xs text-[#00000073]">一级分组合计：<b>' + round1(totalWeight) + '</b> / 100；等级阈值：优秀 ≥ ' + model.levels.excellent + '，良好 ≥ ' + model.levels.good + '，合格 ≥ ' + model.levels.pass + '。</p>';
    return html;
  }
  function openRuleDetail(id) {
    var r = findRule(id);
    if (!r) return;
    var html = '<p class="mb-2"><b>规则：</b>' + esc(r.name) + '（' + r.version + '）' + ruleStatusTag(r) + '</p>';
    html += '<p class="mb-2"><b>适用对象：</b>' + r.vehicleType + '　<b>周期：</b>' + r.periodType + '　<b>生效：</b>' + r.effectiveStart + ' ~ ' + r.effectiveEnd + '</p>';
    html += '<p class="mb-3"><b>定期生成：</b>' + esc(r.schedule) + '　<b>手动停用：</b>' + (r.manuallyDisabled ? '是' : '否') + '</p>';
    html += '<h4 class="text-sm font-semibold mt-3 mb-2">完整计分模型</h4>' + modelSummaryHtml(r.model);
    openModal('规则配置详情 - ' + r.name, html, { wide: true, maxHeight: '88vh', fullscreen: true, footer: '<button class="ant-btn ant-btn-primary" onclick="closeModal()">关闭</button>' });
    toggleModalFullscreen();
  }
  function openVersionHistory(id) {
    var r = findRule(id);
    if (!r) return;
    var versions = r.versions || [];
    var html = '<p class="mb-3"><b>规则：</b>' + esc(r.name) + '　<b>当前版本：</b>' + r.version + '</p>';
    html += '<table class="ant-table"><thead><tr><th>版本</th><th>快照时间</th><th>配置摘要</th><th>操作</th></tr></thead><tbody>';
    if (!versions.length) html += '<tr><td colspan="4" class="text-center text-[#00000040]">暂无历史版本</td></tr>';
    versions.forEach(function (v) {
      var m = v.model || {};
      var total = GROUPS.reduce(function (s, g) { return s + ((m.groupScores && m.groupScores[g.code]) || 0); }, 0);
      html += '<tr><td>' + v.version + '</td><td>' + v.time + '</td><td class="text-xs">分组合计 ' + total + '｜加分上限 ' + ((m.bonusCap == null) ? '—' : m.bonusCap) + '｜指标 ' + ((m.indicators || []).length) + ' 个</td><td><button class="ant-btn-link" onclick="viewVersionSnapshot(\'' + id + '\',\'' + v.version + '\')">查看快照</button></td></tr>';
    });
    html += '</tbody></table>';
    openModal('版本历史 - ' + r.name, html, { wide: true, footer: '<button class="ant-btn ant-btn-primary" onclick="closeModal()">关闭</button>' });
  }
  function viewVersionSnapshot(id, version) {
    var r = findRule(id);
    if (!r) return;
    var snap = null;
    (r.versions || []).forEach(function (v) { if (v.version === version) snap = v; });
    if (!snap) return;
    var html = '<p class="mb-2"><b>规则：</b>' + esc(snap.name) + '（' + snap.id + '）　<b>适用对象：</b>' + snap.vehicleType + '　<b>手动停用：</b>' + (snap.manuallyDisabled ? '是' : '否') + '</p><p class="mb-3"><b>版本：</b>' + snap.version + '　<b>快照时间：</b>' + snap.time + '　<b>生效：</b>' + (snap.effectiveStart || '—') + ' ~ ' + (snap.effectiveEnd || '—') + '</p>';
    html += modelSummaryHtml(snap.model);
    openModal('版本快照 - ' + version, html, { wide: true, maxHeight: '88vh', fullscreen: true, footer: '<button class="ant-btn ant-btn-primary" onclick="closeModal()">关闭</button>' });
    toggleModalFullscreen();
  }
  function copyRule(id) {
    var r = findRule(id);
    if (!r) return;
    var copy = deepClone(r);
    copy.id = nextRuleId();
    copy.name = r.name + '（副本）';
    copy.version = 'V1.0';
    copy.versions = [];
    copy.manuallyDisabled = true;
    rulesData.push(copy);
    renderRules();
    var st = ruleStatus(copy);
    alert('已复制评估规则 ' + copy.id + '，当前状态：' + st + (st === '已过期' ? '，请修改生效日期后再启用。' : '。'));
  }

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
  // ===== 规则新建/编辑表单 =====
  function openNewRuleModal() {
    var ym = todayStr().slice(0, 7);
    var draft = {
      id: '', name: ym.slice(0, 4) + '年' + (parseInt(ym.slice(5, 7), 10)) + '月评估规则',
      vehicleType: '测试车辆', periodType: '月度',
      effectiveStart: ym + '-01', effectiveEnd: lastDayOfMonth(ym),
      schedule: '每月1日 02:00 生成上月报告（北京时间）', version: 'V1.0', manuallyDisabled: false,
      model: defaultModel(), versions: [], _isNew: true
    };
    openRuleForm(draft);
  }
  function openEditRuleModal(id) {
    var r = findRule(id);
    if (!r) return;
    var draft = deepClone(r);
    draft._isNew = false;
    openRuleForm(draft);
  }
  function ruleModelTableHtml(model) {
    var html = '<table class="ant-table mb-4 rf-model-table"><thead><tr><th style="width:170px">一级分组</th><th>指标 / 扣分与加分情形</th><th style="width:64px">单位</th><th style="width:110px">分值</th><th style="width:210px">封顶 / 组内合计</th><th style="width:120px">单次分值</th></tr></thead><tbody>';
    GROUPS.forEach(function (g) {
      var sum = groupStdSum(model, g.code);
      var weight = model.groupScores[g.code] || 0;
      var summary = groupRuleSummary(model, g.code);
      var collapsed = !!ruleCollapsedGroups[g.code];
      var bal = balanceInfo(sum, weight);
      var toggleTitle = collapsed ? '展开' : '收起';
      html += '<tr class="group-row rf-group-row" data-group="' + g.code + '"><td><button type="button" class="rf-collapse-btn" onclick="toggleRuleGroup(\'' + g.code + '\')" title="' + toggleTitle + g.name + '" aria-label="' + toggleTitle + g.name + '" aria-expanded="' + (collapsed ? 'false' : 'true') + '">' + (collapsed ? '▸' : '▾') + '</button><span class="rf-code-badge rf-code-group">' + g.code + '</span><span>' + g.name + '</span></td>';
      html += '<td class="text-xs">' + (collapsed ? '<span class="rf-node-meta" style="margin-left:0">' + summary.indicators + ' 个指标 · ' + summary.rules + ' 条可用细则</span>' : '') + '</td><td></td>';
      html += '<td><input class="ant-input rf-group-score" data-code="' + g.code + '" type="number" step="0.01" min="0" value="' + weight + '" title="分组分值" aria-label="分组分值" style="width:72px" onchange="onRuleGroupWeightChange(\'' + g.code + '\',this.value)"></td>';
      html += '<td><div class="rf-balance-line"><span id="rf-sum-' + g.code + '">' + sum + '</span><span class="text-[#00000040]">/</span><span id="rf-w-' + g.code + '">' + weight + '</span><span id="rf-balance-' + g.code + '" class="rf-balance-tag ' + bal.cls + '">' + bal.text + '</span></div><div class="text-[11px] text-[#00000040]">组内合计 / 分组分值</div></td><td></td></tr>';
      if (collapsed) return;
      indicatorsOfGroup(model, g.code).forEach(function (ind) {
        var all = ind.rules || [];
        var enabled = all.filter(function (r) { return r.enabled !== false; });
        html += '<tr class="rf-ind-row"><td></td><td><span class="rf-code-badge">' + ind.code + '</span><span class="font-medium text-[#000000d9]">' + esc(ind.name) + '</span><span class="rf-node-meta">可用细则 ' + enabled.length + '/' + all.length + '</span></td><td></td><td><input class="ant-input rf-ind-score" data-code="' + ind.code + '" type="number" step="0.01" min="0" value="' + (ind.stdScore == null ? 0 : ind.stdScore) + '" title="指标标准分值" aria-label="指标标准分值" style="width:72px" onchange="onRuleIndicatorScoreChange(\'' + ind.code + '\',this.value)"></td><td><input class="ant-input rf-ind-cap" data-code="' + ind.code + '" type="number" step="0.01" min="0" value="' + (ind.cap == null ? '' : ind.cap) + '" placeholder="留空按标准分值" title="单项封顶" aria-label="单项封顶" style="width:100px" onchange="onRuleIndicatorCapChange(\'' + ind.code + '\',this.value)"></td><td></td></tr>';
        if (!enabled.length) {
          html += '<tr class="rf-empty-row"><td></td><td colspan="5" style="padding-left:52px">暂无启用细则</td></tr>';
        } else {
          enabled.forEach(function (r) {
            var idx = all.indexOf(r);
            html += '<tr class="rf-rule-row"><td></td><td><div class="rf-node-rule"><span class="rf-tree">└</span><span>' + esc(r.caseName) + '</span></div></td><td class="text-xs">' + r.unit + '</td><td></td><td></td><td><div class="rf-point-wrap"><span class="rf-point-sign rf-point-deduct">−</span><input class="ant-input rf-case-points rf-point-deduct" data-code="' + ind.code + '" data-idx="' + idx + '" type="number" step="0.01" min="0" value="' + r.points + '" title="单次扣分分值" aria-label="单次扣分分值" style="width:60px" onchange="onRuleCasePointChange(\'' + ind.code + '\',' + idx + ',this.value)"><span class="rf-point-unit">分</span></div></td></tr>';
          });
        }
      });
    });
    var bonusSummary = groupRuleSummary(model, 'G6');
    var bonusCollapsed = !!ruleCollapsedGroups.G6;
    html += '<tr class="group-row rf-group-row" data-group="G6"><td><button type="button" class="rf-collapse-btn" onclick="toggleRuleGroup(\'G6\')" title="' + (bonusCollapsed ? '展开' : '收起') + '加分项" aria-label="' + (bonusCollapsed ? '展开' : '收起') + '加分项" aria-expanded="' + (bonusCollapsed ? 'false' : 'true') + '">' + (bonusCollapsed ? '▸' : '▾') + '</button><span class="rf-code-badge rf-code-group">G6</span><span>加分项</span></td>';
    html += '<td class="text-xs">' + (bonusCollapsed ? '<span class="rf-node-meta" style="margin-left:0">' + bonusSummary.indicators + ' 个指标 · ' + bonusSummary.rules + ' 条可用细则</span>' : '') + '</td><td></td>';
    html += '<td><input class="ant-input rf-bonus-input" id="rf-bonus" type="number" step="0.01" min="0" max="10" value="' + model.bonusCap + '" title="加分上限" aria-label="加分上限" style="width:72px"></td><td><span class="rf-node-meta" style="margin-left:0">本期暂不计算</span></td><td></td></tr>';
    if (!bonusCollapsed) {
      indicatorsOfGroup(model, 'G6').forEach(function (ind) {
        var all = ind.rules || [];
        var enabled = all.filter(function (r) { return r.enabled !== false; });
        html += '<tr class="rf-ind-row"><td></td><td><span class="rf-code-badge">' + ind.code + '</span><span class="font-medium text-[#000000d9]">' + esc(ind.name) + '</span><span class="rf-node-meta">可用细则 ' + enabled.length + '/' + all.length + '</span></td><td></td><td></td><td><input class="ant-input rf-ind-cap" data-code="' + ind.code + '" type="number" step="0.01" min="0" value="' + (ind.cap == null ? '' : ind.cap) + '" placeholder="单项封顶" title="单项封顶" aria-label="单项封顶" style="width:100px" onchange="onRuleIndicatorCapChange(\'' + ind.code + '\',this.value)"></td><td></td></tr>';
        if (!enabled.length) {
          html += '<tr class="rf-empty-row"><td></td><td colspan="5" style="padding-left:52px">评估参数配置中未启用该加分项细则</td></tr>';
        } else {
          enabled.forEach(function (r) {
            var idx = all.indexOf(r);
            html += '<tr class="rf-rule-row"><td></td><td><div class="rf-node-rule"><span class="rf-tree">└</span><span>' + esc(r.caseName) + '</span></div></td><td class="text-xs">' + r.unit + '</td><td></td><td></td><td><div class="rf-point-wrap"><span class="rf-point-sign rf-point-bonus">+</span><input class="ant-input rf-case-points rf-point-bonus" data-code="' + ind.code + '" data-idx="' + idx + '" type="number" step="0.01" min="0" value="' + r.points + '" title="单次加分分值" aria-label="单次加分分值" style="width:60px" onchange="onRuleCasePointChange(\'' + ind.code + '\',' + idx + ',this.value)"><span class="rf-point-unit">分</span></div></td></tr>';
          });
        }
      });
    }
    html += '</tbody></table>';
    return html;
  }
  function openRuleForm(draft) {
    ruleDraft = draft;
    ruleCollapsedGroups = {};
    var model = draft.model;
    var html = '<div class="grid grid-cols-2 gap-4">';
    html += '<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>规则名称</div><div class="ant-form-control"><input class="ant-input" id="rf-name" value="' + esc(draft.name) + '"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>适用对象</div><div class="ant-form-control"><select class="ant-input" id="rf-type">' + ['全部车辆', '测试车辆', '示范应用车辆', '商业化试点车辆'].map(function (t) { return '<option ' + (draft.vehicleType === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">周期类型</div><div class="ant-form-control"><input class="ant-input" id="rf-period" value="月度" disabled></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">定期生成调度</div><div class="ant-form-control"><input class="ant-input" id="rf-schedule" value="每月1日 02:00 生成上月报告（北京时间）" readonly></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">生效开始</div><div class="ant-form-control"><input class="ant-input" id="rf-start" type="date" value="' + draft.effectiveStart + '"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">生效结束</div><div class="ant-form-control"><input class="ant-input" id="rf-end" type="date" value="' + draft.effectiveEnd + '"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">规则状态</div><div class="ant-form-control"><span id="rf-status-text" class="text-sm">' + (draft._isNew ? '保存后按生效日期自动判定' : ruleStatus(draft)) + '</span> <label class="ml-3 text-xs"><input type="checkbox" id="rf-disabled" ' + (draft.manuallyDisabled ? 'checked' : '') + ' onchange="onRuleDisabledChange(this.checked)"> 手动停用</label></div></div>';
    html += '</div>';

    html += '<div class="flex justify-between items-center mt-4 mb-2"><h4 class="text-sm font-semibold text-[#000000d9]">计分模型与扣分细则</h4><div class="flex items-center gap-2"><button class="ant-btn ant-btn-sm" onclick="syncRuleScopeFromTemplate()" title="仅同步评估参数配置的最新启停范围，不改变分值">同步细则启停</button><button class="ant-btn ant-btn-sm" onclick="resetRuleScoresToDefault()" title="仅恢复评分办法默认分值，不改变启停范围">恢复默认分值</button></div></div>';
    html += '<div class="rf-legend"><span class="rf-legend-item"><i class="rf-legend-swatch group"></i>一级分组</span><span class="rf-legend-item"><i class="rf-legend-swatch ind"></i>指标</span><span class="rf-legend-item"><i class="rf-legend-swatch rule"></i>扣分/加分情形</span><span class="rf-legend-item"><span class="rf-point-deduct">−</span>扣分</span><span class="rf-legend-item"><span class="rf-point-bonus">+</span>加分</span><span class="rf-legend-actions"><button type="button" class="ant-btn-link" onclick="setAllRuleGroups(false)">全部展开</button><button type="button" class="ant-btn-link" onclick="setAllRuleGroups(true)">全部收起</button></span></div>';
    html += '<div class="ant-table-wrapper" id="rf-model-wrap">' + ruleModelTableHtml(model) + '</div>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2">等级阈值</h4>';
    html += '<div class="grid grid-cols-3 gap-4"><div class="ant-form-item"><div class="ant-form-label">优秀 ≥</div><div class="ant-form-control"><input class="ant-input" id="rf-lv-excellent" type="number" step="0.01" min="0" value="' + model.levels.excellent + '"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">良好 ≥</div><div class="ant-form-control"><input class="ant-input" id="rf-lv-good" type="number" step="0.01" min="0" value="' + model.levels.good + '"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">合格 ≥</div><div class="ant-form-control"><input class="ant-input" id="rf-lv-pass" type="number" step="0.01" min="0" value="' + model.levels.pass + '"></div></div></div>';
    var totalInit = round2(GROUPS.reduce(function (s, g) { return s + (model.groupScores[g.code] || 0); }, 0));
    var totalBal = balanceInfo(totalInit, 100);
    html += '<p class="text-xs text-[#00000073] mt-2">一级分组合计：<b id="rf-group-total">' + totalInit + '</b>（须等于 100）<span id="rf-group-total-status" class="rf-balance-tag ' + totalBal.cls + '">' + totalBal.text + '</span></p>';
    html += '<p id="rf-error" role="alert" style="color:#ff4d4f;margin-top:16px"></p>';

    openModal(draft._isNew ? '新建评估规则' : '编辑评估规则 - ' + draft.name, html, {
      wide: true, maxHeight: '90vh', fullscreen: true,
      footer: '<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitRuleForm()">' + (draft._isNew ? '提交创建' : '保存修改（生成新版本）') + '</button>',
      onOpen: updateRuleModelSummary
    });
    toggleModalFullscreen();
  }
  function updateRuleModelSummary() {
    if (!ruleDraft) return;
    var total = 0;
    GROUPS.forEach(function (g) {
      var w = ruleDraft.model.groupScores[g.code] || 0;
      var sum = groupStdSum(ruleDraft.model, g.code);
      total = round2(total + w);
      var sumEl = $('rf-sum-' + g.code), wEl = $('rf-w-' + g.code);
      if (sumEl) { sumEl.textContent = sum; sumEl.style.color = cents(sum) !== cents(w) ? '#ff4d4f' : ''; }
      if (wEl) wEl.textContent = w;
      var balEl = $('rf-balance-' + g.code);
      if (balEl) { var info = balanceInfo(sum, w); balEl.className = 'rf-balance-tag ' + info.cls; balEl.textContent = info.text; }
    });
    var totalEl = $('rf-group-total');
    if (totalEl) { totalEl.textContent = total; totalEl.style.color = cents(total) !== 10000 ? '#ff4d4f' : ''; }
    var totalStatusEl = $('rf-group-total-status');
    if (totalStatusEl) { var tInfo = balanceInfo(total, 100); totalStatusEl.className = 'rf-balance-tag ' + tInfo.cls; totalStatusEl.textContent = tInfo.text; }
  }
  function onRuleGroupWeightChange(code, val) {
    var w = readNumber(val);
    if (!validNumber(w)) { ruleDraft.model.groupScores[code] = w; updateRuleModelSummary(); return; }
    var inds = indicatorsOfGroup(ruleDraft.model, code).slice().sort(function (a,b) { return a.code.localeCompare(b.code); });
    var sum = inds.reduce(function (s,i) { return s + (i.stdScore || 0); },0), used = 0;
    var values = inds.map(function (ind,idx) {
      var value = idx === inds.length-1 ? round2(w-used) : round2(sum > 0 ? ind.stdScore/sum*w : w/inds.length);
      used = round2(used+value); return value;
    });
    if (values.some(function (v) { return !validNumber(v); })) { alert('尾差导致无效标准分，请手工配平'); return; }
    ruleDraft.model.groupScores[code] = w;
    inds.forEach(function (ind,idx) { ind.stdScore = values[idx]; });
    document.querySelectorAll('.rf-ind-score').forEach(function (inp) {
      var c = inp.getAttribute('data-code');
      var ind = findModelIndicator(ruleDraft.model, c);
      if (ind) inp.value = ind.stdScore;
    });
    updateRuleModelSummary();
  }
  function onRuleIndicatorScoreChange(code, val) {
    var ind = findModelIndicator(ruleDraft.model, code);
    if (!ind) return;
    ind.stdScore = readNumber(val);
    updateRuleModelSummary();
  }
  function onRuleIndicatorCapChange(code, val) {
    var ind = findModelIndicator(ruleDraft.model, code);
    if (!ind) return;
    ind.cap = val === '' ? null : readNumber(val);
  }
  function onRuleCasePointChange(code, idx, val) {
    var ind = findModelIndicator(ruleDraft.model, code);
    if (!ind || !ind.rules[idx]) return;
    ind.rules[idx].points = readNumber(val);
  }
    function onRuleDisabledChange(checked) {
    if (!ruleDraft) return;
    ruleDraft.manuallyDisabled = checked;
    var el = $('rf-status-text');
    if (el) el.textContent = ruleDraft._isNew ? '保存后按生效日期自动判定' : ruleStatus(ruleDraft);
  }
  function refreshRuleModelTable() {
    if (!ruleDraft) return;
    var wrap = $('rf-model-wrap');
    if (!wrap) return;
    var top = wrap.scrollTop, left = wrap.scrollLeft;
    wrap.innerHTML = ruleModelTableHtml(ruleDraft.model);
    wrap.scrollTop = top;
    wrap.scrollLeft = left;
    updateRuleModelSummary();
  }
  function toggleRuleGroup(code) {
    if (!ruleDraft) return;
    var body = document.querySelector('#modal-mask .ant-modal-body');
    var selector = '#modal-mask .rf-group-row[data-group="' + code + '"]';
    var before = document.querySelector(selector);
    var beforeTop = before ? before.getBoundingClientRect().top : null;
    ruleCollapsedGroups[code] = !ruleCollapsedGroups[code];
    refreshRuleModelTable();
    var after = document.querySelector(selector);
    if (body && beforeTop != null && after) {
      body.scrollTop = body.scrollTop + (after.getBoundingClientRect().top - beforeTop);
    }
  }
  function setAllRuleGroups(collapsed) {
    if (!ruleDraft) return;
    GROUPS.forEach(function (g) { ruleCollapsedGroups[g.code] = collapsed; });
    ruleCollapsedGroups.G6 = collapsed;
    refreshRuleModelTable();
  }
  function syncRuleScopeFromTemplate() {
    if (!ruleDraft) return;
    if (!confirm('将按评估参数配置的最新启停结果同步可用细则范围；不会改变已设置的分组分值、指标标准分值、封顶和细则分值。是否继续？')) return;
    syncModelFromDOM();
    ruleDraft.model.indicators.forEach(function (ind) {
      var tpl = null;
      savedTemplate.forEach(function (t) { if (t.code === ind.code) tpl = t; });
      if (!tpl) return;
      (ind.rules || []).forEach(function (r, idx) {
        var src = null;
        (tpl.rules || []).forEach(function (tr) { if (tr.caseName === r.caseName) src = tr; });
        if (!src) src = (tpl.rules || [])[idx];
        if (src) r.enabled = src.enabled !== false;
      });
    });
    ruleDraft.model.templateVersion = 'T' + templateVersion;
    refreshRuleModelTable();
  }
  function resetRuleScoresToDefault() {
    if (!ruleDraft) return;
    if (!confirm('将恢复评分办法默认分值：分组分值、指标标准分值、单项封顶、扣分/加分细则分值、加分上限和等级阈值；不会改变当前细则启停范围。是否继续？')) return;
    syncModelFromDOM();
    var defaults = defaultModel();
    ruleDraft.model.groupScores = defaults.groupScores;
    ruleDraft.model.bonusCap = defaults.bonusCap;
    ruleDraft.model.levels = defaults.levels;
    ruleDraft.model.indicators.forEach(function (ind) {
      var d = null;
      defaults.indicators.forEach(function (x) { if (x.code === ind.code) d = x; });
      if (!d) return;
      ind.stdScore = d.stdScore;
      ind.cap = d.cap;
      (ind.rules || []).forEach(function (r, idx) {
        var dr = null;
        (d.rules || []).forEach(function (x) { if (x.caseName === r.caseName) dr = x; });
        if (!dr) dr = (d.rules || [])[idx];
        if (dr) r.points = dr.points;
      });
    });
    refreshRuleModelTable();
    if ($('rf-lv-excellent')) $('rf-lv-excellent').value = ruleDraft.model.levels.excellent;
    if ($('rf-lv-good')) $('rf-lv-good').value = ruleDraft.model.levels.good;
    if ($('rf-lv-pass')) $('rf-lv-pass').value = ruleDraft.model.levels.pass;
    updateRuleModelSummary();
  }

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
  function submitRuleForm() {
    if (!ruleDraft) return;
    syncModelFromDOM();
    var err = null;
    try { err = validateRuleDraft(); } catch (e) { err = e.message; }
    if (err) { $('rf-error').textContent = err; $('rf-error').scrollIntoView({ block: 'nearest' }); return; }
    var base = {
      name: $('rf-name').value.trim(),
      vehicleType: $('rf-type').value,
      periodType: $('rf-period').value,
      effectiveStart: $('rf-start').value,
      effectiveEnd: $('rf-end').value,
      schedule: $('rf-schedule').value,
      manuallyDisabled: $('rf-disabled') ? $('rf-disabled').checked : false,
      model: deepClone(ruleDraft.model)
    };
    var saved = null;
    if (ruleDraft._isNew) {
      base.id = nextRuleId();
      base.version = 'V1.0';
      base.versions = [];
      rulesData.push(base);
      saved = base;
    } else {
      var r = findRule(ruleDraft.id);
      if (!r) return;
      r.versions = r.versions || [];
      r.versions.push(snapshotForRule(r));
      var versionParts = r.version.replace('V', '').split('.');
      Object.assign(r, base);
      r.version = 'V' + versionParts[0] + '.' + (Number(versionParts[1] || 0) + 1);
      saved = r;
    }
    closeModal();
    renderRules();
    alert('评估规则已保存，当前状态：' + ruleStatus(saved) + (saved.version ? '，版本：' + saved.version : ''));
  }

  // ===== 列表筛选与分页 =====
  function optionHtml(values, current, placeholder) {
    var html = '<option value="">' + (placeholder || '全部') + '</option>';
    values.forEach(function (v) {
      html += '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    return html;
  }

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
  // ===== 车辆评估报告 =====
  function renderVehicle() {
    var st = UI.vehicle;
    var list = vehicleFiltered();
    clampPage(st, list.length);
    var start = (st.page - 1) * st.pageSize;
    var pageRows = list.slice(start, start + st.pageSize);
    var html = '<div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">车辆评估报告列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openCreateVehicleReport()">+ 手动创建报告</button></div>';
    html += '<div class="filter-bar"><div class="filter-row">';
    html += '<div class="filter-item"><label>车辆VIN/车牌</label><input id="vf-keyword" class="ant-input" value="' + esc(st.keyword) + '" placeholder="输入VIN或车牌搜索"></div>';
    html += '<div class="filter-item"><label>所属企业</label><select id="vf-enterprise" class="ant-input">' + optionHtml(enterpriseNames, st.enterprise) + '</select></div>';
    html += '<div class="filter-item"><label>评估等级</label><select id="vf-level" class="ant-input">' + optionHtml(['优秀', '良好', '合格', '不合格'], st.level) + '</select></div>';
    html += '<div class="filter-item"><label>生成方式</label><select id="vf-gentype" class="ant-input">' + optionHtml(['定期生成', '手动创建'], st.genType) + '</select></div>';
    html += '<div class="filter-item"><label>评估周期</label><input id="vf-start" class="ant-input" type="date" value="' + st.periodStart + '"><span>至</span><input id="vf-end" class="ant-input" type="date" value="' + st.periodEnd + '"></div>';
    html += '<div class="filter-item"><label for="vf-rule">评估规则</label><select id="vf-rule" class="ant-input">' + ruleOptions(vehicleReports, st.ruleId) + '</select></div>';
    html += scopeControl('vf-history',st.latestOnly);
    html += '<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary" onclick="queryVehicles()">查询</button><button class="ant-btn" onclick="resetVehicleFilters()">重置</button></div>';
    html += '</div></div>';
    html += '<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>报告编号</th><th>车辆VIN</th><th>车牌号</th><th>所属企业</th><th>评估规则</th><th>评估周期</th><th>测试时长</th><th>最终得分</th><th>评估等级</th><th>生成方式</th><th>报告状态</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
    if (!pageRows.length) html += '<tr><td colspan="13" class="text-center text-[#00000040]">暂无符合条件的车辆评估报告</td></tr>';
    pageRows.forEach(function (r) {
      html += '<tr><td>' + r.reportId + '</td><td class="text-xs">' + r.vin + '</td><td>' + r.plate + '</td><td>' + r.enterprise + '</td><td class="text-xs">' + esc(r.ruleName) + '<br><span class="text-[#00000040]">' + r.ruleVersion + '</span></td><td>' + r.period + '<div class="text-xs text-[#00000040]">' + r.periodStart + ' ~ ' + r.periodEnd + '</div></td><td class="text-right">' + r.testDuration + '</td><td class="font-semibold text-right">' + r.score + '</td><td>' + levelTag(r.level) + '</td><td>' + (r.genType === '定期生成' ? '<span class="ant-tag ant-tag-default">定期生成</span>' : '<span class="ant-tag ant-tag-processing">手动创建</span>') + '</td><td>' + reportStatusTag(r) + '</td><td class="text-xs">' + r.genTime + '</td><td><div class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="openVehicleReportDetail(\'' + r.reportId + '\')">查看</button><button class="ant-btn-link" onclick="downloadReportPdf(\'' + r.reportId + '\')">下载PDF</button></div></td></tr>';
    });
    html += '</tbody></table></div>';
    html += '<div class="flex items-center justify-end px-4 py-3"><div id="pagerBarVehicle"></div></div></div>';
    $('tab-vehicle').innerHTML = html;
    mountPager('vehicle', 'pagerBarVehicle', list.length, renderVehicle);
  }
  function queryVehicles() {
    if ($('vf-start').value && $('vf-end').value && $('vf-start').value > $('vf-end').value) { alert('开始日期不得晚于结束日期，已保留原查询结果'); return; }
    var st = UI.vehicle;
    st.keyword = $('vf-keyword').value.trim();
    st.enterprise = $('vf-enterprise').value;
    st.level = $('vf-level').value;
    st.genType = $('vf-gentype').value;
    st.periodStart = $('vf-start').value;
    st.periodEnd = $('vf-end').value;
    st.latestOnly = $('vf-history').value === 'latest';
    st.ruleId = $('vf-rule').value;
    st.page = 1;
    renderVehicle();
  }
  function resetVehicleFilters() {
    UI.vehicle.keyword = ''; UI.vehicle.enterprise = ''; UI.vehicle.level = ''; UI.vehicle.genType = '';
    UI.vehicle.periodStart = ''; UI.vehicle.periodEnd = ''; UI.vehicle.latestOnly = false; UI.vehicle.ruleId = ''; UI.vehicle.page = 1;
    renderVehicle();
  }
  function openCreateVehicleReport() {
    var active = rulesData.filter(eligibleRule).sort(function (a,b) { return b.effectiveStart.localeCompare(a.effectiveStart); });
    if (!active.length) { alert('暂无已开始且未停用的规则，无法生成或补报'); return; }
    var ym = todayStr().slice(0, 7);
    var html = '<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估规则</div><div class="ant-form-control"><select class="ant-input" id="vrep-rule" onchange="onVehicleRuleChange()">' + active.map(function (r) { return '<option value="' + r.id + '">' + esc(r.name) + '（' + r.vehicleType + ' / ' + r.version + '）</option>'; }).join('') + '</select></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">已选车辆</div><div class="ant-form-control"><span id="vrep-count" class="font-semibold">0</span> 辆 <button class="ant-btn ant-btn-sm ml-2" onclick="toggleVehiclePickAll(true)">全选</button><button class="ant-btn ant-btn-sm ml-2" onclick="toggleVehiclePickAll(false)">清空</button></div></div></div>';
    html += '<div id="vrep-list" class="pick-list mb-3"></div>';
    html += '<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估开始时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="vrep-start" onchange="updateReportCutoff(' + "'vrep'" + ')" value="' + ym + '-01"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估结束时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="vrep-end" onchange="updateReportCutoff(' + "'vrep'" + ')" value="' + lastDayOfMonth(ym) + '"></div></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">备注说明</div><div class="ant-form-control"><textarea class="ant-input" id="vrep-note" style="height:60px;padding:8px 12px" placeholder="可填写手动生成原因或特殊说明"></textarea></div></div>';
    html += '<p class="text-xs text-[#00000073] mb-3" id="vrep-cutoff"></p>';
    openModal('手动创建车辆评估报告', html, {
      wide: true, maxHeight: '88vh',
      footer: '<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitVehicleReport()">生成报告</button>'
    });
    onVehicleRuleChange();
  }
  function updateReportCutoff(prefix) {
    var end = $(prefix + '-end'), hint = $(prefix + '-cutoff');
    if (hint && end && end.value) hint.textContent = '完整评估周期保留所选起止日期；数据截至 ' + dataCutoff(end.value, nowStr()) + '（北京时间），未来日期不视为无扣分数据。';
  }
  function onVehicleRuleChange() {
    var ruleId = $('vrep-rule') ? $('vrep-rule').value : '';
    var rule = findRule(ruleId);
    var box = $('vrep-list');
    if (rule) { $('vrep-start').value = rule.effectiveStart; $('vrep-end').value = rule.effectiveEnd; updateReportCutoff('vrep'); }
    if (!box) return;
    if (!rule) { box.innerHTML = '<div class="text-xs text-[#00000040]">请选择评估规则</div>'; return; }
    var vs = vehicleLedger.filter(function (v) { return matchesRule(v,rule); });
    if (!vs.length) { box.innerHTML = '<div class="text-xs text-[#00000040]">该规则适用对象下暂无车辆</div>'; return; }
    box.innerHTML = vs.map(function (v) {
      return '<label class="pick-row"><input type="checkbox" class="vrep-check" value="' + v.vin + '" onchange="updateVehiclePickCount()"><span><b>' + v.vin + '</b>　' + v.plate + '　' + v.enterprise + '　<span class="text-[#00000073]">' + v.status + '</span></span></label>';
    }).join('');
    updateVehiclePickCount();
  }
  function toggleVehiclePickAll(checked) {
    document.querySelectorAll('.vrep-check').forEach(function (c) { c.checked = checked; });
    updateVehiclePickCount();
  }
  function updateVehiclePickCount() {
    var n = document.querySelectorAll('.vrep-check:checked').length;
    if ($('vrep-count')) $('vrep-count').textContent = n;
  }
  function submitVehicleReport() {
    var ruleId = $('vrep-rule') ? $('vrep-rule').value : '';
    var rule = findRule(ruleId);
    if (!rule) { alert('请选择评估规则'); return; }
    var vins = [];
    document.querySelectorAll('.vrep-check:checked').forEach(function (c) { vins.push(c.value); });
    if (!vins.length) { alert('请至少选择 1 辆车辆'); return; }
    var start = $('vrep-start').value, end = $('vrep-end').value;
    var error = generationError(rule,start,end);
    if (error) { alert(error); return; }
    var note = $('vrep-note').value.trim();
    var made = 0, failures = [], generatedAt = nowStr();
    vins.forEach(function (vin, idx) {
      var v = null;
      vehicleLedger.forEach(function (x) { if (x.vin === vin) v = x; });
      if (!v || !matchesRule(v,rule)) { failures.push(vin + '：与规则范围不匹配'); return; }
      try { vehicleReports.push(buildVehicleReport(v, rule, start, end, '手动创建', note, 0, generatedAt)); made++; }
      catch (e) { failures.push(vin + '：' + e.message); }
    });
    if (!made) { alert('生成失败：' + failures.join('；')); return; }
    refreshLatestFlags();
    recalcEnterpriseRanks();
    if (failures.length) {
      document.querySelectorAll('.vrep-check').forEach(function (el) { el.checked = failures.some(function (f) { return f.startsWith(el.value); }); });
      updateVehiclePickCount();
    } else closeModal();
    UI.vehicle.page = 1; UI.reports.page = 1;
    renderVehicle(); renderEnterprise(); renderReports();
    alert('目标 ' + vins.length + ' 辆，成功 ' + made + ' 份，失败 ' + failures.length + ' 份' + (failures.length ? '；' + failures.join('；') + '。仅保留失败对象供重试。' : ''));
  }

  // ===== 企业评估报告 =====
  function renderEnterprise() {
    var st = UI.enterprise;
    var list = enterpriseFiltered();
    clampPage(st, list.length);
    var start = (st.page - 1) * st.pageSize;
    var pageRows = list.slice(start, start + st.pageSize);
    var html = '<div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">企业评估报告列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openCreateEnterpriseReport()">+ 手动创建报告</button></div>';
    html += '<div class="filter-bar"><div class="filter-row">';
    html += '<div class="filter-item"><label>企业名称</label><input id="ef-keyword" class="ant-input" value="' + esc(st.keyword) + '" placeholder="输入企业名称搜索"></div>';
    html += '<div class="filter-item"><label>评估等级</label><select id="ef-level" class="ant-input">' + optionHtml(['优秀', '良好', '合格', '不合格'], st.level) + '</select></div>';
    html += '<div class="filter-item"><label>生成方式</label><select id="ef-gentype" class="ant-input">' + optionHtml(['定期生成', '手动创建'], st.genType) + '</select></div>';
    html += '<div class="filter-item"><label>评估周期</label><input id="ef-start" class="ant-input" type="date" value="' + st.periodStart + '"><span>至</span><input id="ef-end" class="ant-input" type="date" value="' + st.periodEnd + '"></div>';
    html += '<div class="filter-item"><label for="ef-rule">评估规则</label><select id="ef-rule" class="ant-input">' + ruleOptions(enterpriseReports, st.ruleId) + '</select></div>';
    html += scopeControl('ef-history',st.latestOnly);
    html += '<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary" onclick="queryEnterprises()">查询</button><button class="ant-btn" onclick="resetEnterpriseFilters()">重置</button></div>';
    html += '</div></div>';
    html += '<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>排名</th><th>报告编号</th><th>企业名称</th><th>评估规则</th><th>评估周期</th><th>正常车辆</th><th>故障车辆</th><th>离线车辆</th><th>综合得分</th><th>评估等级</th><th>生成方式</th><th>报告状态</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
    if (!pageRows.length) html += '<tr><td colspan="14" class="text-center text-[#00000040]">暂无符合条件的企业评估报告</td></tr>';
    pageRows.forEach(function (r) {
      var rankCls = r.isLatest ? (r.rank === 1 ? 'top1' : (r.rank === 2 ? 'top2' : (r.rank === 3 ? 'top3' : ''))) : '';
      html += '<tr><td class="text-center"><span class="rank-badge ' + rankCls + '">' + (r.isLatest ? (r.rankPending ? '同分待定' : (r.rank || '—')) : '—') + '</span></td><td>' + r.reportId + '</td><td class="font-medium">' + esc(r.name) + '</td><td class="text-xs">' + esc(r.ruleName) + '<br><span class="text-[#00000040]">' + r.ruleVersion + '</span></td><td>' + r.period + '<div class="text-xs text-[#00000040]">' + r.periodStart + ' ~ ' + r.periodEnd + '</div></td><td class="text-right">' + r.normalCnt + '</td><td class="text-right">' + r.faultCnt + '</td><td class="text-right">' + r.offlineCnt + '</td><td class="font-semibold text-right">' + r.score + '</td><td>' + levelTag(r.level) + '</td><td>' + (r.genType === '定期生成' ? '<span class="ant-tag ant-tag-default">定期生成</span>' : '<span class="ant-tag ant-tag-processing">手动创建</span>') + '</td><td>' + reportStatusTag(r) + '</td><td class="text-xs">' + r.genTime + '</td><td><div class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="openEnterpriseReportDetail(\'' + r.reportId + '\')">查看</button><button class="ant-btn-link" onclick="downloadReportPdf(\'' + r.reportId + '\')">下载PDF</button></div></td></tr>';
    });
    html += '</tbody></table></div>';
    html += '<div class="flex items-center justify-end px-4 py-3"><div id="pagerBarEnterprise"></div></div></div>';
    $('tab-enterprise').innerHTML = html;
    mountPager('enterprise', 'pagerBarEnterprise', list.length, renderEnterprise);
  }
  function queryEnterprises() {
    if ($('ef-start').value && $('ef-end').value && $('ef-start').value > $('ef-end').value) { alert('开始日期不得晚于结束日期，已保留原查询结果'); return; }
    var st = UI.enterprise;
    st.keyword = $('ef-keyword').value.trim();
    st.level = $('ef-level').value;
    st.genType = $('ef-gentype').value;
    st.periodStart = $('ef-start').value;
    st.periodEnd = $('ef-end').value;
    st.latestOnly = $('ef-history').value === 'latest';
    st.ruleId = $('ef-rule').value;
    st.page = 1;
    renderEnterprise();
  }
  function resetEnterpriseFilters() {
    UI.enterprise.keyword = ''; UI.enterprise.level = ''; UI.enterprise.genType = '';
    UI.enterprise.periodStart = ''; UI.enterprise.periodEnd = ''; UI.enterprise.latestOnly = false; UI.enterprise.ruleId = ''; UI.enterprise.page = 1;
    renderEnterprise();
  }
  function openCreateEnterpriseReport() {
    var active = rulesData.filter(eligibleRule).sort(function (a,b) { return b.effectiveStart.localeCompare(a.effectiveStart); });
    if (!active.length) { alert('暂无已开始且未停用的规则，无法生成或补报'); return; }
    var ym = todayStr().slice(0, 7);
    var html = '<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估规则</div><div class="ant-form-control"><select class="ant-input" id="erep-rule" onchange="onEnterpriseRuleChange()">' + active.map(function (r) { return '<option value="' + r.id + '">' + esc(r.name) + '（' + r.vehicleType + ' / ' + r.version + '）</option>'; }).join('') + '</select></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">已选企业</div><div class="ant-form-control"><span id="erep-count" class="font-semibold">0</span> 家 <button class="ant-btn ant-btn-sm ml-2" onclick="toggleEnterprisePickAll(true)">全选</button><button class="ant-btn ant-btn-sm ml-2" onclick="toggleEnterprisePickAll(false)">清空</button></div></div></div>';
    html += '<div id="erep-list" class="pick-list mb-3"></div>';
    html += '<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估开始时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="erep-start" onchange="updateReportCutoff(' + "'erep'" + ')" value="' + ym + '-01"></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估结束时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="erep-end" onchange="updateReportCutoff(' + "'erep'" + ')" value="' + lastDayOfMonth(ym) + '"></div></div></div>';
    html += '<div class="ant-form-item"><div class="ant-form-label">备注说明</div><div class="ant-form-control"><textarea class="ant-input" id="erep-note" style="height:60px;padding:8px 12px" placeholder="可填写手动生成原因或特殊说明"></textarea></div></div>';
    html += '<p class="text-xs text-[#00000073] mb-3" id="erep-cutoff"></p>';
    openModal('手动创建企业评估报告', html, {
      wide: true, maxHeight: '88vh',
      footer: '<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitEnterpriseReport()">生成报告</button>'
    });
    onEnterpriseRuleChange();
  }
  function onEnterpriseRuleChange() {
    var ruleId = $('erep-rule') ? $('erep-rule').value : '';
    var rule = findRule(ruleId);
    var box = $('erep-list');
    if (rule) { $('erep-start').value = rule.effectiveStart; $('erep-end').value = rule.effectiveEnd; updateReportCutoff('erep'); }
    if (!box) return;
    if (!rule) { box.innerHTML = '<div class="text-xs text-[#00000040]">请选择评估规则</div>'; return; }
    var es = enterpriseNames.filter(function (e) {
      return vehicleLedger.some(function (v) { return v.enterprise === e && matchesRule(v,rule); });
    });
    if (!es.length) { box.innerHTML = '<div class="text-xs text-[#00000040]">该规则适用对象下暂无关联企业</div>'; return; }
    box.innerHTML = es.map(function (e) {
      var vs = vehicleLedger.filter(function (v) { return v.enterprise === e && matchesRule(v,rule); });
      return '<label class="pick-row"><input type="checkbox" class="erep-check" value="' + e + '" onchange="updateEnterprisePickCount()"><span><b>' + e + '</b>　' + vs.length + ' 辆车　<span class="text-[#00000073]">' + vs.map(function (v) { return v.plate; }).join('、') + '</span></span></label>';
    }).join('');
    updateEnterprisePickCount();
  }
  function toggleEnterprisePickAll(checked) {
    document.querySelectorAll('.erep-check').forEach(function (c) { c.checked = checked; });
    updateEnterprisePickCount();
  }
  function updateEnterprisePickCount() {
    var n = document.querySelectorAll('.erep-check:checked').length;
    if ($('erep-count')) $('erep-count').textContent = n;
  }
  function submitEnterpriseReport() {
    var ruleId = $('erep-rule') ? $('erep-rule').value : '';
    var rule = findRule(ruleId);
    if (!rule) { alert('请选择评估规则'); return; }
    var es = [];
    document.querySelectorAll('.erep-check:checked').forEach(function (c) { es.push(c.value); });
    if (!es.length) { alert('请至少选择 1 家企业'); return; }
    var start = $('erep-start').value, end = $('erep-end').value;
    var error = generationError(rule,start,end);
    if (error) { alert(error); return; }
    var note = $('erep-note').value.trim();
    if (es.some(function (e) { return !vehicleLedger.some(function (v) { return v.enterprise === e && matchesRule(v,rule); }); })) { alert('所选企业在本规则范围内无匹配车辆'); return; }
    var made = 0, failures = [], generatedAt = nowStr();
    es.forEach(function (e, idx) {
      try { enterpriseReports.push(buildEnterpriseReport(e, rule, start, end, '手动创建', note, 0, generatedAt)); made++; }
      catch (error) { failures.push(e + '：' + error.message); }
    });
    refreshLatestFlags();
    recalcEnterpriseRanks();
    if (failures.length) {
      document.querySelectorAll('.erep-check').forEach(function (el) { el.checked = failures.some(function (f) { return f.startsWith(el.value); }); });
      updateEnterprisePickCount();
    } else closeModal();
    UI.enterprise.page = 1; UI.reports.page = 1;
    renderEnterprise(); renderVehicle(); renderReports();
    alert('目标 ' + es.length + ' 家，成功 ' + made + ' 份，失败 ' + failures.length + ' 份' + (failures.length ? '；' + failures.join('；') + '。仅保留失败对象供重试。' : ''));
  }

  // ===== 车辆评估详情 =====
  function findVehicleReport(reportId) {
    for (var i = 0; i < vehicleReports.length; i++) if (vehicleReports[i].reportId === reportId) return vehicleReports[i];
    return null;
  }
  function openVehicleReportDetail(reportId) {
    var r = findVehicleReport(reportId);
    if (!r) { alert('报告不存在或当前不可访问'); return; }
    var lv = r.ruleSnapshot.levels;
    var vehicle = { status: r.vehicleStatus }; 
    var html = '<div class="score-card"><div class="score-value" style="color:' + scoreColor(r.score, lv) + '">' + r.score + '</div><div class="score-level">' + levelTag(r.level) + '<span class="ml-2 text-xs text-[#00000073]">车辆得分 = 参与指标得分合计 ÷ 参与分值合计 × 100</span></div></div>';
    html += '<div class="ant-descriptions">';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">报告编号</div><div class="ant-descriptions-value">' + r.reportId + '</div><div class="ant-descriptions-label">报告状态</div><div class="ant-descriptions-value">' + reportStatusTag(r) + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">车辆VIN</div><div class="ant-descriptions-value">' + r.vin + '</div><div class="ant-descriptions-label">车牌号</div><div class="ant-descriptions-value">' + r.plate + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">所属企业</div><div class="ant-descriptions-value">' + esc(r.enterprise) + '</div><div class="ant-descriptions-label">车辆类型</div><div class="ant-descriptions-value">' + r.vehicleType + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">评估规则</div><div class="ant-descriptions-value">' + esc(r.ruleName) + '（' + r.ruleVersion + '）</div><div class="ant-descriptions-label">评估周期</div><div class="ant-descriptions-value">' + r.period + '（' + r.periodStart + ' ~ ' + r.periodEnd + '）</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">测试时长</div><div class="ant-descriptions-value">' + r.testDuration + '</div><div class="ant-descriptions-label">车辆状态</div><div class="ant-descriptions-value">' + (vehicle ? vehicle.status : '—') + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">生成方式</div><div class="ant-descriptions-value">' + (r.genType === '定期生成' ? '<span class="ant-tag ant-tag-default">定期生成</span>' : '<span class="ant-tag ant-tag-processing">手动创建</span>') + '</div><div class="ant-descriptions-label">生成时间</div><div class="ant-descriptions-value">' + r.genTime + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">备注说明</div><div class="ant-descriptions-value">' + (r.note ? esc(r.note) : '—') + '</div><div class="ant-descriptions-label">计分口径</div><div class="ant-descriptions-value"><span class="mode-badge mode-penalty">扣分制</span> 企业级指标不参与车辆计算</div></div></div>';

    html += '<div class="summary-strip"><span>数据截至 <b>' + r.dataCutoff + '</b>（北京时间）</span><span>规则 <b>' + r.ruleId + ' / ' + r.ruleVersion + '</b></span><span>加分 <b>本期暂不计算</b></span><span>' + r.dataMode + '</span></div>';
    html += '<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';
    html += '<table class="ant-table mb-2"><thead><tr><th>一级分组</th><th>分组分值（车辆参与指标标准分值合计）</th><th>组内扣分</th><th>组得分</th></tr></thead><tbody>';
    r.groups.forEach(function (g) {
      html += '<tr><td>' + g.name + '（' + g.code + '）</td><td class="text-right">' + g.score + (g.code === 'G2' ? ' <span class="text-xs text-[#00000040]">（R03 不参与）</span>' : '') + '</td><td class="text-right" style="color:#ff4d4f">' + (g.deduct ? '-' + g.deduct : '0') + '</td><td class="text-right font-semibold">' + g.earned + '</td></tr>';
    });
    html += '</tbody></table><p class="text-xs text-[#00000073] mb-4">车辆参与分值合计：' + r.participatingScore + ' 分。' + (r.participatingScore === 0 ? '无有效参与指标，得分记 0，不表示存在违章。' : '') + '</p>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">指标得分汇总</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>一级分组</th><th>指标</th><th>标准分值</th><th>本期扣分</th><th>指标得分</th><th>计分说明</th></tr></thead><tbody>';
    var shown = 0;
    r.ruleSnapshot.indicators.forEach(function (ind) {
      if (ind.dim !== 'vehicle' || ind.mode !== 'penalty' || ind.group === 'G6') return;
      var res = null;
      r.indicatorResults.forEach(function (x) { if (x.code === ind.code) res = x; });
      if (!res) return;
      shown++;
      html += '<tr><td>' + groupName(ind.group) + '</td><td>' + ind.code + ' ' + esc(ind.name) + '</td><td class="text-right">' + res.stdScore + '</td><td class="text-right" style="color:#ff4d4f">' + (res.deduct ? '-' + res.deduct : '0') + '</td><td class="text-right font-semibold">' + res.score + '</td><td class="text-xs text-[#00000073]">本期累计扣分 ' + res.raw + '，单项封顶 ' + (res.cap == null ? '按标准分值' : res.cap) + '，有效扣分 ' + res.deduct + '</td></tr>';
    });
    if (!shown) html += '<tr><td colspan="6" class="text-center text-[#00000040]">本周期无车辆参与指标</td></tr>';
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">扣分明细</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>指标</th><th>扣分情形</th><th>次数</th><th>单次扣分</th><th>累计扣分</th><th>证据引用</th></tr></thead><tbody>';
    if (!r.items.length) html += '<tr><td colspan="6" class="text-center text-[#00000040]">本周期无扣分记录</td></tr>';
    r.items.forEach(function (it) {
      html += '<tr><td>' + it.name + '</td><td class="text-xs">' + esc(it.caseName) + '</td><td class="text-right">' + it.count + it.unit + '</td><td class="text-right">' + it.unitPoints + '</td><td class="text-right" style="color:#ff4d4f">-' + it.deduct + '</td><td class="text-xs text-[#00000073]">' + esc(it.evidence) + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">等级判定标准</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>分数区间</th><th>等级</th><th>判定说明</th></tr></thead><tbody>';
    levelRows(lv).forEach(function (lc) {
      html += '<tr' + (r.level === lc.level ? ' style="background:#f6ffed"' : '') + '><td class="font-semibold">' + lc.range + '</td><td>' + levelTag(lc.level) + '</td><td class="text-xs text-[#00000073]">' + lc.desc + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<details class="mb-4"><summary class="cursor-pointer text-xs text-[#1677ff]">查看完整计分模型快照</summary><div class="mt-2">' + modelSummaryHtml(r.ruleSnapshot) + '</div></details>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2">历史得分趋势</h4>';
    html += '<div id="vTrendChart" style="height:200px;"></div>';
    openModal('车辆评估报告 - ' + r.reportId, html, {
      wide: true, maxHeight: '88vh',
      footer: '<button class="ant-btn" onclick="closeModal()">关闭</button><button class="ant-btn ant-btn-primary" onclick="downloadReportPdf(\'' + r.reportId + '\')">下载PDF报告</button>',
      onOpen: function () {
        var points = vehicleReports.filter(function (x) { return x.vin === r.vin && x.ruleId === r.ruleId && x.isLatest && x.periodEnd <= r.periodEnd; }).sort(function (a, b) { return a.periodEnd < b.periodEnd ? -1 : 1; }).slice(-6);
        var c = initChart('vTrendChart');
        if (!c) return;
        c.setOption({
          tooltip: { trigger: 'axis' },
          xAxis: { type: 'category', data: points.map(function (x) { return x.periodKey; }), axisLabel: { fontSize: 10 } },
          yAxis: { type: 'value', name: '得分', min: 0, max: 100 },
          series: [{ type: 'line', data: points.map(function (x) { return x.score; }), smooth: true, symbolSize: 6, lineStyle: { color: '#1677ff', width: 2 }, itemStyle: { color: '#1677ff' }, name: '得分' }, { name: '该版本合格线', type: 'line', symbol: 'none', lineStyle: { color: '#f5222d', type: 'dashed' }, data: points.map(function (x) { return x.ruleSnapshot.levels.pass; }) }],
          grid: { left: 48, right: 24, top: 30, bottom: 30 }
        });
      }
    });
  }

  // ===== 企业评估详情 =====
  function findEnterpriseReport(reportId) {
    for (var i = 0; i < enterpriseReports.length; i++) if (enterpriseReports[i].reportId === reportId) return enterpriseReports[i];
    return null;
  }
  function openEnterpriseReportDetail(reportId) {
    var r = findEnterpriseReport(reportId);
    if (!r) { alert('报告不存在或当前不可访问'); return; }
    var lv = r.ruleSnapshot.levels;
    var html = '<div class="score-card"><div class="score-value" style="color:' + scoreColor(r.score, lv) + '">' + r.score + '</div><div class="score-level">' + levelTag(r.level) + (r.isLatest ? '<span class="ml-2 text-xs text-[#00000073]">同规则同周期排名：' + (r.rankPending ? '同分名次待确认' : r.rank + ' 名') + '</span>' : '<span class="ml-2 text-xs text-[#00000073]">历史报告不参与当前排名</span>') + '</div></div>';
    html += '<div class="ant-descriptions">';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">报告编号</div><div class="ant-descriptions-value">' + r.reportId + '</div><div class="ant-descriptions-label">报告状态</div><div class="ant-descriptions-value">' + reportStatusTag(r) + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">企业名称</div><div class="ant-descriptions-value">' + esc(r.name) + '</div><div class="ant-descriptions-label">评估规则</div><div class="ant-descriptions-value">' + esc(r.ruleName) + '（' + r.ruleVersion + '）</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">评估周期</div><div class="ant-descriptions-value">' + r.period + '（' + r.periodStart + ' ~ ' + r.periodEnd + '）</div><div class="ant-descriptions-label">生成方式</div><div class="ant-descriptions-value">' + (r.genType === '定期生成' ? '<span class="ant-tag ant-tag-default">定期生成</span>' : '<span class="ant-tag ant-tag-processing">手动创建</span>') + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">正常车辆数</div><div class="ant-descriptions-value">' + r.normalCnt + '</div><div class="ant-descriptions-label">故障车辆数</div><div class="ant-descriptions-value">' + r.faultCnt + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">离线车辆数</div><div class="ant-descriptions-value">' + r.offlineCnt + '</div><div class="ant-descriptions-label">正常车辆平均得分</div><div class="ant-descriptions-value">' + (r.avgNormal == null ? '—' : r.avgNormal) + '</div></div>';
    html += '<div class="ant-descriptions-row"><div class="ant-descriptions-label">生成时间</div><div class="ant-descriptions-value">' + r.genTime + '</div><div class="ant-descriptions-label">备注说明</div><div class="ant-descriptions-value">' + (r.note ? esc(r.note) : '—') + '</div></div></div>';

    html += '<div class="summary-strip"><span>数据截至 <b>' + r.dataCutoff + '</b>（北京时间）</span><span>规则 <b>' + r.ruleId + ' / ' + r.ruleVersion + '</b></span><span>加分 <b>本期暂不计算</b></span><span>' + r.dataMode + '</span></div>';
    html += '<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';
    html += '<table class="ant-table mb-2"><thead><tr><th>一级分组</th><th>分组分值（权重）</th><th>企业级指标扣分</th><th>车辆级指标汇总扣分</th><th>组内扣分</th><th>组得分</th></tr></thead><tbody>';
    r.groups.forEach(function (g) {
      html += '<tr><td>' + g.name + '（' + g.code + '）</td><td class="text-right">' + g.weight + '</td><td class="text-right" style="color:#ff4d4f">' + (g.enterpriseDeduct ? '-' + g.enterpriseDeduct : '0') + '</td><td class="text-right" style="color:#ff4d4f">' + (g.vehicleDeduct ? '-' + g.vehicleDeduct : '0') + '</td><td class="text-right" style="color:#ff4d4f">' + (g.deduct ? '-' + g.deduct : '0') + (g.capped ? ' <span class="text-xs text-[#00000040]">（按组封顶）</span>' : '') + '</td><td class="text-right font-semibold">' + g.earned + '</td></tr>';
    });
    html += '<tr><td>加分项</td><td colspan="5">本期暂不计算，仅保留配置</td></tr>';
    html += '</tbody></table><p class="text-xs text-[#00000073] mb-4">企业得分 = 各一级分组得分合计，范围 1~100 分。</p>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">企业级指标扣分明细</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>指标</th><th>扣分情形</th><th>次数</th><th>单次扣分</th><th>累计扣分</th><th>证据引用</th></tr></thead><tbody>';
    if (!r.enterpriseItems.length) html += '<tr><td colspan="6" class="text-center text-[#00000040]">本周期无企业级指标扣分</td></tr>';
    r.enterpriseItems.forEach(function (it) {
      html += '<tr><td>' + it.name + '</td><td class="text-xs">' + esc(it.caseName) + '</td><td class="text-right">' + it.count + it.unit + '</td><td class="text-right">' + it.unitPoints + '</td><td class="text-right" style="color:#ff4d4f">-' + it.deduct + '</td><td class="text-xs text-[#00000073]">' + esc(it.evidence) + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">车辆级指标汇总明细</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>指标</th><th>涉及车辆数</th><th>累计次数</th><th>累计扣分</th><th>证据引用</th></tr></thead><tbody>';
    if (!r.vehicleItems.length) html += '<tr><td colspan="5" class="text-center text-[#00000040]">本周期车辆级指标无扣分</td></tr>';
    r.vehicleItems.forEach(function (it) {
      html += '<tr><td>' + it.name + '</td><td class="text-right">' + it.vehicles + '</td><td class="text-right">' + it.count + '</td><td class="text-right" style="color:#ff4d4f">-' + it.deduct + '</td><td class="text-xs text-[#00000073]">' + (it.evidence && it.evidence.length ? esc(it.evidence.join('；')) : '关联车辆周期内最新评估报告') + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">加分记录</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>加分项</th><th>依据</th><th>加分</th></tr></thead><tbody>';
    if (!r.bonusItems.length) html += '<tr><td colspan="3" class="text-center text-[#00000040]">本期暂不计算：B01~B04 无可用数据，仅保留配置</td></tr>';
    r.bonusItems.forEach(function (b) {
      html += '<tr><td>' + b.name + '</td><td class="text-xs text-[#00000073]">' + esc(b.evidence) + '</td><td class="text-right" style="color:#52c41a">+' + b.points + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">企业测试车辆信息</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>车辆编号（VIN）</th><th>车牌号</th><th>测试时长</th><th>车辆评估得分</th><th>车辆状态</th><th>评价结果来源</th></tr></thead><tbody>';
    r.vehicles.forEach(function (v) {
      var tag = v.status === '正常' ? 'ant-tag-success' : (v.status === '故障' ? 'ant-tag-warning' : 'ant-tag-error');
      html += '<tr><td class="text-xs">' + v.vin + '</td><td>' + v.plate + '</td><td class="text-right">' + v.testDuration + '</td><td class="text-right font-semibold">' + (v.score == null ? '<span class="text-[#00000040]">未评估</span>' : v.score) + '</td><td><span class="ant-tag ' + tag + '">' + v.status + '</span></td><td class="text-xs">' + esc(v.source) + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">等级判定标准</h4>';
    html += '<table class="ant-table mb-4"><thead><tr><th>分数区间</th><th>等级</th><th>判定说明</th></tr></thead><tbody>';
    levelRows(lv).forEach(function (lc) {
      html += '<tr' + (r.level === lc.level ? ' style="background:#f6ffed"' : '') + '><td class="font-semibold">' + lc.range + '</td><td>' + levelTag(lc.level) + '</td><td class="text-xs text-[#00000073]">' + lc.desc + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<details class="mb-4"><summary class="cursor-pointer text-xs text-[#1677ff]">查看完整计分模型快照</summary><div class="mt-2">' + modelSummaryHtml(r.ruleSnapshot) + '</div></details>';

    html += '<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">车辆构成与历史趋势</h4>';
    html += '<div class="grid grid-cols-2 gap-4"><div class="card"><div id="ePieChart" style="height:240px;"></div></div><div class="card"><div id="eTrendChart" style="height:240px;"></div></div></div>';
    openModal('企业评估报告 - ' + r.reportId, html, {
      wide: true, maxHeight: '88vh',
      footer: '<button class="ant-btn" onclick="closeModal()">关闭</button><button class="ant-btn ant-btn-primary" onclick="downloadReportPdf(\'' + r.reportId + '\')">下载PDF报告</button>',
      onOpen: function () {
        var pc = initChart('ePieChart');
        if (pc) {
          pc.setOption({
            tooltip: { trigger: 'item' },
            legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
            series: [{
              type: 'pie', radius: ['42%', '66%'], center: ['50%', '44%'],
              data: [
                { value: r.normalCnt, name: '正常', itemStyle: { color: '#52c41a' } },
                { value: r.faultCnt, name: '故障', itemStyle: { color: '#fa8c16' } },
                { value: r.offlineCnt, name: '离线', itemStyle: { color: '#f5222d' } }
              ],
              label: { formatter: '{b}\n{d}%', fontSize: 10 }
            }]
          });
        }
        var points = enterpriseReports.filter(function (x) { return x.name === r.name && x.ruleId === r.ruleId && x.isLatest && x.periodEnd <= r.periodEnd; }).sort(function (a, b) { return a.periodEnd < b.periodEnd ? -1 : 1; }).slice(-6);
        var tc = initChart('eTrendChart');
        if (tc) {
          tc.setOption({
            tooltip: { trigger: 'axis' },
            xAxis: { type: 'category', data: points.map(function (x) { return x.periodKey; }), axisLabel: { fontSize: 10 } },
            yAxis: { type: 'value', name: '得分', min: 0, max: 100 },
            series: [{ type: 'line', data: points.map(function (x) { return x.score; }), smooth: true, symbolSize: 6, lineStyle: { color: '#1677ff', width: 2 }, itemStyle: { color: '#1677ff' }, name: '得分' }, { name: '该版本合格线', type: 'line', symbol: 'none', lineStyle: { color: '#f5222d', type: 'dashed' }, data: points.map(function (x) { return x.ruleSnapshot.levels.pass; }) }],
            grid: { left: 48, right: 24, top: 30, bottom: 30 }
          });
        }
      }
    });
  }

  // ===== 评估报告管理 =====
  function allReports() {
    var list = [];
    vehicleReports.forEach(function (r) {
      list.push({
        reportId: r.reportId, reportType: '车辆评估报告',
        target: r.vin + ' / ' + r.plate, owner: r.enterprise,
        ruleId: r.ruleId, ruleName: r.ruleName, ruleVersion: r.ruleVersion, period: r.period, periodStart: r.periodStart, periodEnd: r.periodEnd, dataCutoff: r.dataCutoff, generationOrder: r.generationOrder,
        score: r.score, level: r.level, genType: r.genType,
        genTime: r.genTime, isLatest: r.isLatest
      });
    });
    enterpriseReports.forEach(function (r) {
      list.push({
        reportId: r.reportId, reportType: '企业评估报告',
        target: r.name, owner: r.name,
        ruleId: r.ruleId, ruleName: r.ruleName, ruleVersion: r.ruleVersion, period: r.period, periodStart: r.periodStart, periodEnd: r.periodEnd, dataCutoff: r.dataCutoff, generationOrder: r.generationOrder,
        score: r.score, level: r.level, genType: r.genType,
        genTime: r.genTime, isLatest: r.isLatest
      });
    });
    list.sort(cmpGenDesc);
    return list;
  }

  function reportFiltered() {
    var st = UI.reports;
    var list = allReports().filter(function (r) {
      if (st.ruleId && r.ruleId !== st.ruleId) return false;
      if (st.type && r.reportType !== st.type) return false;
      return true;
    });
    return latestObjects(list,function (r) { return r.reportType + '|' + (r.reportType === '车辆评估报告' ? r.target.split(' / ')[0] : r.owner); },st.latestOnly).filter(function (r) {
      var date = r.genTime.slice(0,10);
      return (!st.keyword || (r.reportId + ' ' + r.target + ' ' + r.owner).toLowerCase().includes(st.keyword.toLowerCase())) &&
        (!st.dateStart || date >= st.dateStart) && (!st.dateEnd || date <= st.dateEnd);
    });
  }
  function renderReports() {
    var st = UI.reports;
    var list = reportFiltered();
    clampPage(st, list.length);
    var start = (st.page - 1) * st.pageSize;
    var pageRows = list.slice(start, start + st.pageSize);
    var selectedCount = Object.keys(st.selected).filter(function (k) { return st.selected[k]; }).length;
    var html = '<div class="card"><div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">评估报告统一管理</h4><div class="flex gap-2"><button class="ant-btn ant-btn-sm" onclick="exportReports(\'excel\')">批量导出 Excel</button><button class="ant-btn ant-btn-sm" onclick="exportReports(\'csv\')">批量导出 CSV</button></div></div>';
    html += '<div class="summary-strip"><span>报告总数 <b>' + allReports().length + '</b></span><span>车辆报告 <b>' + vehicleReports.length + '</b></span><span>企业报告 <b>' + enterpriseReports.length + '</b></span><span>已选 <b id="report-selected-count">' + selectedCount + '</b> 项</span></div>';
    html += '<div class="filter-bar"><div class="filter-row">';
    html += '<div class="filter-item"><label>报告类型</label><select id="rp-type" class="ant-input">' + optionHtml(['车辆评估报告', '企业评估报告'], st.type, '全部类型') + '</select></div>';
    html += '<div class="filter-item"><label>关键字</label><input id="rp-keyword" class="ant-input" value="' + esc(st.keyword) + '" placeholder="报告编号 / VIN / 车牌 / 企业"></div>';
    html += '<div class="filter-item"><label>报告时间</label><input id="rp-start" class="ant-input" type="date" value="' + st.dateStart + '"><span>至</span><input id="rp-end" class="ant-input" type="date" value="' + st.dateEnd + '"></div>';
    html += '<div class="filter-item"><label for="rp-rule">评估规则</label><select id="rp-rule" class="ant-input">' + ruleOptions(allReports(), st.ruleId) + '</select></div>';
    html += scopeControl('rp-history',st.latestOnly);
    html += '<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary" onclick="queryReports()">查询</button><button class="ant-btn" onclick="resetReportFilters()">重置</button></div>';
    html += '</div></div>';
    html += '<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th class="text-center" style="width:44px"><input type="checkbox" id="rp-all" onchange="toggleAllReports(this.checked)"></th><th>报告编号</th><th>报告类型</th><th>对象</th><th>所属企业</th><th>评估规则</th><th>评估周期</th><th>最终得分</th><th>评估等级</th><th>生成方式</th><th>报告状态</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
    if (!pageRows.length) html += '<tr><td colspan="13" class="text-center text-[#00000040]">暂无符合条件的评估报告</td></tr>';
    pageRows.forEach(function (r) {
      var viewFn = r.reportType === '车辆评估报告' ? 'openVehicleReportDetail' : 'openEnterpriseReportDetail';
      html += '<tr><td class="text-center"><input type="checkbox" class="rf-check" value="' + r.reportId + '" ' + (st.selected[r.reportId] ? 'checked' : '') + ' onchange="toggleReportSelection(\'' + r.reportId + '\',this.checked)"></td>';
      html += '<td>' + r.reportId + '</td><td>' + (r.reportType === '车辆评估报告' ? '<span class="ant-tag ant-tag-processing">车辆</span>' : '<span class="ant-tag ant-tag-success">企业</span>') + '</td>';
      html += '<td class="text-xs">' + esc(r.target) + '</td><td>' + esc(r.owner) + '</td><td class="text-xs">' + esc(r.ruleName) + '<br><span class="text-[#00000040]">' + r.ruleVersion + '</span></td><td>' + r.period + '<div class="text-xs text-[#00000040]">' + r.periodStart + ' ~ ' + r.periodEnd + '</div></td><td class="text-right font-semibold">' + r.score + '</td><td>' + levelTag(r.level) + '</td><td>' + (r.genType === '定期生成' ? '<span class="ant-tag ant-tag-default">定期生成</span>' : '<span class="ant-tag ant-tag-processing">手动创建</span>') + '</td><td>' + reportStatusTag(r) + '</td><td class="text-xs">' + r.genTime + '</td><td><div class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="' + viewFn + '(\'' + r.reportId + '\')">查看</button><button class="ant-btn-link" onclick="downloadReportPdf(\'' + r.reportId + '\')">下载PDF</button></div></td></tr>';
    });
    html += '</tbody></table></div>';
    html += '<div class="flex items-center justify-between px-4 py-3"><div class="text-xs text-[#00000073]">已选 <b id="report-selected-count-2">' + selectedCount + '</b> 项</div><div id="pagerBarReport"></div></div></div></div>';
    $('tab-reports').innerHTML = html;
    var allBox = $('rp-all');
    if (allBox) allBox.checked = pageRows.length > 0 && pageRows.every(function (r) { return st.selected[r.reportId]; });
    mountPager('reports', 'pagerBarReport', list.length, renderReports);
  }
  function queryReports() {
    if ($('rp-start').value && $('rp-end').value && $('rp-start').value > $('rp-end').value) { alert('开始日期不得晚于结束日期，已保留原查询结果'); return; }
    var st = UI.reports;
    st.type = $('rp-type').value;
    st.keyword = $('rp-keyword').value.trim();
    st.dateStart = $('rp-start').value;
    st.dateEnd = $('rp-end').value;
    st.latestOnly = $('rp-history').value === 'latest';
    st.ruleId = $('rp-rule').value;
    st.page = 1;
    renderReports();
  }
  function resetReportFilters() {
    var st = UI.reports;
    st.type = ''; st.keyword = ''; st.dateStart = ''; st.dateEnd = ''; st.latestOnly = false; st.ruleId = ''; st.page = 1;
    renderReports();
  }
  function toggleReportSelection(reportId, checked) {
    UI.reports.selected[reportId] = checked;
    if (!checked) delete UI.reports.selected[reportId];
    updateReportSelectedCount();
  }
  function updateReportSelectedCount() {
    var n = Object.keys(UI.reports.selected).filter(function (k) { return UI.reports.selected[k]; }).length;
    var a = $('report-selected-count'), b = $('report-selected-count-2');
    if (a) a.textContent = n;
    if (b) b.textContent = n;
  }
  function toggleAllReports(checked) {
    var list = reportFiltered();
    var start = (UI.reports.page - 1) * UI.reports.pageSize;
    list.slice(start, start + UI.reports.pageSize).forEach(function (r) {
      if (checked) UI.reports.selected[r.reportId] = true;
      else delete UI.reports.selected[r.reportId];
    });
    renderReports();
  }

  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g,'""') + '"';
  }
  function downloadFile(content, filename, mime) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); },1000);
  }
  function exportReports(fmt) {
    var selected = allReports().filter(function (r) { return UI.reports.selected[r.reportId]; });
    if (!selected.length) { alert('请先勾选需要导出的报告记录'); return; }
    var headers = ['报告编号','报告类型','对象','所属企业','规则编号','评估规则','规则版本','评估周期','评估开始日期','评估结束日期','数据截止时间','最终得分','评估等级','生成方式','周期状态','生成时间','数据说明'];
    var rows = selected.map(function (r) {
      return [r.reportId,r.reportType,r.target,r.owner,r.ruleId,r.ruleName,r.ruleVersion,r.period,r.periodStart,r.periodEnd,r.dataCutoff,r.score,r.level,r.genType,r.isLatest?'周期有效':'历史',r.genTime,'演示数据，未接入上游业务'];
    });
    var name = '评估报告_演示_' + todayStr().replace(/-/g,'') + '_' + rows.length + '条';
    try {
      if (fmt === 'csv') downloadFile('\ufeff' + [headers].concat(rows).map(function (row) { return row.map(csvCell).join(','); }).join('\r\n'),name+'.csv','text/csv;charset=utf-8');
      else downloadFile(window.EvaluationFiles.xlsx(headers,rows),name+'.xlsx');
    } catch (error) { alert('导出失败，勾选已保留，请重试：' + error.message); }
  }
  function downloadReportPdf(reportId) {
    var r = findVehicleReport(reportId) || findEnterpriseReport(reportId);
    if (!r) { alert('报告不存在或当前不可访问'); return; }
    var vehicle = !!r.vin, snapshot = r.ruleSnapshot;
    var lines = [vehicle ? '车辆评估报告' : '企业评估报告','原型演示数据，不作为正式业务评价结果',
      '报告编号：'+r.reportId,'对象：'+(vehicle?r.vin+' / '+r.plate:r.name),'所属企业：'+(vehicle?r.enterprise:r.name),
      '评估规则：'+r.ruleId+' / '+r.ruleName+' / '+r.ruleVersion,
      '适用对象：'+snapshot.vehicleType,'完整周期：'+r.periodStart+' ~ '+r.periodEnd,
      '数据截至：'+r.dataCutoff+'（北京时间）','生成时间：'+r.genTime+'（北京时间）',
      '生成方式：'+r.genType,'操作人：'+r.operator,'备注：'+(r.note||'无'),
      '最终得分：'+r.score+'；等级：'+r.level,
      '加分：本期暂不计算；仅保留规则配置',
      '等级阈值：优秀≥'+snapshot.levels.excellent+'，良好≥'+snapshot.levels.good+'，合格≥'+snapshot.levels.pass];
    if (vehicle) lines.push('车辆类型：'+r.vehicleType+'；状态：'+r.vehicleStatus+'；测试时长：'+r.testDuration,
      '车辆参与分值合计：'+r.participatingScore+'；全部停用指标不参与分子和分母',
      '计分：参与指标得分合计 / 参与标准分合计 × 100（无有效参与指标记 0）');
    else lines.push('基础分：'+r.baseScore+'；综合得分限制为 1~100',
      '构成：正常 '+r.normalCnt+'，故障 '+r.faultCnt+'，离线 '+r.offlineCnt,
      '正常车辆平均分：'+(r.avgNormal==null?'无正常车辆':r.avgNormal),
      '企业仅汇总本规则匹配车辆，同规则、版本、周期及截止时间的一份结果');
    lines.push('','一级分组得分');
    r.groups.forEach(function (g) {
      lines.push(g.code+' '+g.name+'：分值 '+(vehicle?g.score:g.weight)+'，扣分 '+g.deduct+'，得分 '+g.earned+(g.capped?'（按组封顶）':''));
      if (!vehicle) lines.push('企业级扣分 '+g.enterpriseDeduct+'；车辆级扣分 '+g.vehicleDeduct);
    });
    function results(title, list) {
      lines.push('',title);
      (list||[]).forEach(function (ind) { lines.push(ind.code+' '+ind.name+'：原始扣分 '+ind.raw+'，封顶 '+ind.cap+'，有效扣分 '+ind.deduct+(ind.score==null?'':'，指标得分 '+ind.score)); });
    }
    function facts(title, items) {
      lines.push('',title);
      if (!items.length) lines.push('本周期无有效扣分记录（演示输入）');
      items.forEach(function (it) {
        lines.push(it.code+' '+it.name+' / '+it.caseName+'：'+it.count+it.unit+' × '+it.unitPoints+' = '+it.deduct,
          '事实时间：'+it.occurredAt+'；证据：'+it.evidence);
      });
    }
    if (vehicle) { results('指标得分明细',r.indicatorResults); facts('扣分事实与证据',r.items); }
    else {
      results('企业级指标明细',r.enterpriseResults); facts('企业级扣分事实',r.enterpriseItems);
      lines.push('','纳入车辆清单与固化结果');
      r.vehicles.forEach(function (v) {
        lines.push(v.vin+' / '+v.plate+' / '+v.type+' / '+v.status,
          '得分 '+v.score+'；时长 '+v.testDuration+'；'+v.source+'；规则 '+v.ruleId+'/'+v.ruleVersion);
        results('该车指标',v.result.indicatorResults); facts('该车扣分事实',v.result.items);
      });
    }
    lines.push('','生成时完整规则快照（后续变更不回溯修改）',
      '生效范围：'+snapshot.effectiveStart+' ~ '+snapshot.effectiveEnd,
      '调度：'+snapshot.schedule+'；手动停用：'+(snapshot.manuallyDisabled?'是':'否'),
      '模板来源：'+snapshot.templateVersion+'；保留加分上限：'+snapshot.bonusCap+'（本期暂不计算）');
    GROUPS.forEach(function (g) { lines.push(g.code+' '+g.name+'：'+snapshot.groupScores[g.code]); });
    snapshot.indicators.forEach(function (ind) {
      lines.push(ind.code+' '+ind.name+'；标准分 '+(ind.stdScore==null?'不适用':ind.stdScore)+'；封顶 '+(ind.cap==null?'按标准分值':ind.cap));
      ind.rules.forEach(function (detail) { lines.push((detail.enabled===false?'[停用] ':'[启用] ')+detail.caseName+'；'+detail.points+' 分/'+detail.unit); });
    });
    try { downloadFile(window.EvaluationFiles.pdf(lines),r.reportId+'_演示.pdf'); }
    catch (error) { alert('PDF 导出失败，请重试：'+error.message); }
  }

  // ===== 初始化 =====
  function injectStyles() {
    if (document.getElementById('evaluation-v2-style')) return;
    var style = document.createElement('style');
    style.id = 'evaluation-v2-style';
    style.textContent = [
      '.pick-list{max-height:260px;overflow:auto;border:1px solid #f0f0f0;border-radius:6px;padding:6px 12px;background:#fff}',
      '.pick-list .pick-row{display:flex;align-items:flex-start;gap:8px;padding:8px 2px;border-bottom:1px dashed #f0f0f0;font-size:13px;color:#000000d9;cursor:pointer;line-height:20px}',
      '.pick-list .pick-row:last-child{border-bottom:none}',
      '.pick-list .pick-row:hover{background:#fafafa}',
      '.pick-list .pick-row input{margin-top:3px;flex:none}',
      '.pick-list .pick-row span{min-width:0;word-break:break-all}',
      '.rf-model-table thead th{background:#fafafa!important;box-shadow:inset 0 -1px 0 #e6f4ff;white-space:nowrap}',
      '#rf-model-wrap{overflow:visible!important;background:#fff}',
      '#rf-model-wrap .rf-model-table{margin-bottom:0!important}',
      '#rf-model-wrap .rf-model-table thead th{position:sticky;top:0;z-index:3}',
      '.ant-table-wrapper.rf-summary-wrap{overflow:visible!important}',
      '.rf-summary-wrap .rf-model-table thead th{position:sticky;top:0;z-index:3}',
      '.rf-model-table tbody tr.rf-group-row td{background:#f0f5ff!important;border-bottom:1px solid #d6e4ff!important;font-weight:600!important;padding-top:10px!important;padding-bottom:10px!important}',
      '.rf-model-table tbody tr.rf-group-row td:first-child{border-left:3px solid #1677ff;padding-left:12px!important}',
      '.rf-model-table tbody tr.rf-group-row:hover td{background:#e8f1ff!important}',
      '.rf-model-table tbody tr.rf-group-row td:nth-child(2){font-weight:400!important}',
      '.rf-model-table tbody tr.rf-ind-row td{background:#fff!important;border-top:1px solid #e6f4ff!important;border-bottom:1px solid #f0f0f0!important;padding-top:10px!important;padding-bottom:10px!important}',
      '.rf-model-table tbody tr.rf-ind-row:hover td{background:#fafafa!important}',
      '.rf-model-table tbody tr.rf-rule-row td{background:#fff!important;border-bottom:1px dashed #f0f0f0!important;color:#00000073!important;font-size:13px!important;padding-top:7px!important;padding-bottom:7px!important}',
      '.rf-model-table tbody tr.rf-rule-row:hover td{background:#fafafa!important}',
      '.rf-model-table tbody tr.rf-empty-row td{background:#fafafa!important;border-bottom:1px dashed #f0f0f0!important;color:#00000040!important;font-size:12px!important;padding-top:7px!important;padding-bottom:7px!important}',
      '.rf-code-badge{display:inline-flex;align-items:center;height:20px;padding:0 6px;margin-right:6px;border-radius:4px;font-size:12px;font-weight:600;color:#1677ff;background:#e6f4ff;border:1px solid #91caff;white-space:nowrap;vertical-align:middle}',
      '.rf-code-badge.rf-code-group{color:#0958d9;background:#d6e4ff;border-color:#adc6ff}',
      '.rf-collapse-btn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-right:4px;padding:0;border:1px solid #91caff;background:#fff;color:#1677ff;cursor:pointer;font-size:12px;line-height:1;border-radius:4px;vertical-align:middle}',
      '.rf-collapse-btn:hover{background:#e6f4ff}',
      '.rf-node-meta{font-size:11px;color:#00000040;margin-left:6px;white-space:nowrap;font-weight:400}',
      '.rf-node-rule{display:flex;align-items:center;gap:6px;padding-left:28px;min-width:0}',
      '.rf-tree{color:#bfbfbf;font-family:monospace;font-size:13px;flex:none}',
      '.rf-point-wrap{display:flex;align-items:center;gap:4px}',
      '.rf-point-sign{font-weight:700;font-size:13px;min-width:10px;text-align:center}',
      '.rf-point-unit{font-size:12px;color:#00000040;white-space:nowrap}',
      '.rf-point-deduct{color:#ff4d4f!important;font-weight:600}',
      '.rf-point-bonus{color:#52c41a!important;font-weight:600}',
      '.rf-model-table .rf-group-score{padding:2px 8px!important;height:28px;background:#f0f5ff!important;border-color:#91caff!important;font-weight:600!important;color:#0958d9!important}',
      '.rf-model-table .rf-ind-score,.rf-model-table .rf-ind-cap{padding:2px 8px!important;height:28px}',
      '.rf-model-table .rf-ind-cap::placeholder{font-size:11px;color:#00000040}',
      '.rf-model-table .rf-bonus-input{padding:2px 8px!important;height:28px;background:#f6ffed!important;border-color:#b7eb8f!important;font-weight:600!important;color:#389e0d!important}',
      '.rf-model-table .rf-case-points{padding:2px 6px!important;height:26px;text-align:right}',
      '.rf-balance-line{display:flex;align-items:center;gap:4px;white-space:nowrap}',
      '.rf-balance-tag{display:inline-flex;align-items:center;height:20px;padding:0 6px;margin-left:4px;border-radius:10px;font-size:11px;font-weight:500;white-space:nowrap}',
      '.rf-balance-tag.ok{color:#389e0d;background:#f6ffed;border:1px solid #b7eb8f}',
      '.rf-balance-tag.bad{color:#cf1322;background:#fff2f0;border:1px solid #ffccc7}',
      '.rf-legend{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin-bottom:6px;font-size:12px;color:#00000073}',
      '.rf-legend-item{display:inline-flex;align-items:center;gap:6px}',
      '.rf-legend-swatch{width:14px;height:14px;border-radius:3px;display:inline-block;flex:none}',
      '.rf-legend-swatch.group{background:#f0f5ff;border-left:3px solid #1677ff;border-top:1px solid #d6e4ff;border-bottom:1px solid #d6e4ff}',
      '.rf-legend-swatch.ind{background:#e6f4ff;border:1px solid #91caff}',
      '.rf-legend-swatch.rule{background:#fff;border:1px dashed #bfbfbf}',
      '.rf-legend-actions{margin-left:auto;display:flex;align-items:center;gap:4px}',
      '.rf-legend-actions .ant-btn-link{height:auto;padding:0 2px;font-size:12px}',
      '#tab-vehicle .filter-item select,#tab-enterprise .filter-item select,#tab-reports .filter-item select{width:180px;max-width:280px}',
      '#vf-rule,#ef-rule,#rp-rule{width:280px!important}',
      '.filter-item input[type=date]{width:144px}',
      '#tab-rules .ant-table{min-width:1060px}',
      '#tab-vehicle .ant-table,#tab-enterprise .ant-table,#tab-reports .ant-table{min-width:1720px}',
      '.rank-badge{width:auto;min-width:24px;padding:0 6px;white-space:nowrap}',
      '.rf-model-table .rf-group-score,.rf-model-table .rf-ind-score,.rf-model-table .rf-ind-cap{width:104px!important}',
      '.rf-model-table .rf-case-points{width:80px!important}',
      '.rf-model-table .rf-bonus-input{width:88px!important}',
      '.ant-table .col-num{text-align:right!important}',
      '.ant-table .col-code,.ant-table .col-action{text-align:center!important}',
      '.filter-item label{flex:none}',
      '.ant-modal-body:is(:has(#rf-name),:has(#vrep-rule),:has(#erep-rule)) .ant-form-item{flex-direction:row;align-items:flex-start;gap:12px;margin-bottom:0}',
      '.ant-modal-body:is(:has(#rf-name),:has(#vrep-rule),:has(#erep-rule)) .ant-form-label{width:104px;flex:none;padding:6px 0 0;line-height:20px}',
      '.ant-modal-body:is(:has(#rf-name),:has(#vrep-rule),:has(#erep-rule)) .ant-form-control{flex:1;width:auto;min-width:0}',
      '.ant-modal-body:has(#rf-name)>p{margin-top:16px}',
      '.ant-modal-body:is(:has(#vrep-rule),:has(#erep-rule))>.ant-form-item{margin:16px 0}',
      '#tab-params .card>div:first-child,#tab-rules .card>div:first-child{flex-wrap:wrap;gap:16px}',
      '#rf-model-wrap .rf-model-table{min-width:1080px}',
      '.ant-tabs{overflow-x:auto;white-space:nowrap}'
    ].join('\n');
    document.head.appendChild(style);
  }
  function alignTables() {
    var numbers = /^(排名|正常车辆|故障车辆|离线车辆|最终得分|综合得分|测试时长|分值|封顶|单次|次数|累计|本期扣分|指标得分|组内扣分|组得分|涉及车辆数|企业级指标扣分|车辆级指标汇总扣分)/;
    document.querySelectorAll('#tab-rules table,#tab-vehicle table,#tab-enterprise table,#tab-reports table,#modal-mask table').forEach(function (table) {
      Array.from(table.querySelectorAll('thead th')).forEach(function (th,index) {
        var title = th.textContent.trim(), cls = numbers.test(title) ? 'col-num' : (/^(报告编号|规则编号|车辆VIN|车辆编号|指标编码|版本|生成时间|快照时间|生效时间)/.test(title) ? 'col-code' : (title === '操作' ? 'col-action' : ''));
        if (cls) { th.classList.add(cls); table.querySelectorAll('tbody tr').forEach(function (row) { if (row.cells.length === th.parentNode.cells.length && row.cells[index]) row.cells[index].classList.add(cls); }); }
      });
    });
  }
  function init() {
    injectStyles();
    generateSampleData();
    renderParams();
    renderRules();
    renderVehicle();
    renderEnterprise();
    renderReports();
    alignTables();
    var alignmentPending = false;
    new MutationObserver(function (records) {
      if (!records.some(function (record) { return record.type === 'childList'; }) || alignmentPending) return;
      alignmentPending = true;
      requestAnimationFrame(function () { alignmentPending = false; alignTables(); });
    }).observe(document.body, { childList: true, subtree: true });
  }

  // 暴露给内联事件与旧页面脚本
  var EXPORTS = {
    switchTab: switchTab,
    renderParams: renderParams, toggleRule: toggleRule, saveParams: saveParams, gotoRules: gotoRules,
    renderRules: renderRules, openRuleDetail: openRuleDetail, openVersionHistory: openVersionHistory,
    viewVersionSnapshot: viewVersionSnapshot, copyRule: copyRule, generateNow: generateNow,
    openNewRuleModal: openNewRuleModal, openEditRuleModal: openEditRuleModal,
    onRuleGroupWeightChange: onRuleGroupWeightChange, onRuleIndicatorScoreChange: onRuleIndicatorScoreChange,
    onRuleIndicatorCapChange: onRuleIndicatorCapChange, onRuleCasePointChange: onRuleCasePointChange,
    onRuleDisabledChange: onRuleDisabledChange,
    toggleRuleGroup: toggleRuleGroup, setAllRuleGroups: setAllRuleGroups,
    syncRuleScopeFromTemplate: syncRuleScopeFromTemplate, resetRuleScoresToDefault: resetRuleScoresToDefault, submitRuleForm: submitRuleForm,
    renderVehicle: renderVehicle, queryVehicles: queryVehicles, resetVehicleFilters: resetVehicleFilters,
    openCreateVehicleReport: openCreateVehicleReport, onVehicleRuleChange: onVehicleRuleChange,
    toggleVehiclePickAll: toggleVehiclePickAll, updateVehiclePickCount: updateVehiclePickCount,
    submitVehicleReport: submitVehicleReport, openVehicleReportDetail: openVehicleReportDetail,
    renderEnterprise: renderEnterprise, queryEnterprises: queryEnterprises, resetEnterpriseFilters: resetEnterpriseFilters,
    openCreateEnterpriseReport: openCreateEnterpriseReport, onEnterpriseRuleChange: onEnterpriseRuleChange,
    toggleEnterprisePickAll: toggleEnterprisePickAll, updateEnterprisePickCount: updateEnterprisePickCount,
    submitEnterpriseReport: submitEnterpriseReport, openEnterpriseReportDetail: openEnterpriseReportDetail,
    renderReports: renderReports, queryReports: queryReports, resetReportFilters: resetReportFilters,
    toggleReportSelection: toggleReportSelection, toggleAllReports: toggleAllReports,
    updateReportCutoff: updateReportCutoff, downloadReportPdf: downloadReportPdf,
    exportReports: exportReports
  };
  Object.keys(EXPORTS).forEach(function (k) { window[k] = EXPORTS[k]; });
  window.__evaluationV2 = { vehicleReports: vehicleReports, enterpriseReports: enterpriseReports, rulesData: rulesData, ledger: vehicleLedger };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
