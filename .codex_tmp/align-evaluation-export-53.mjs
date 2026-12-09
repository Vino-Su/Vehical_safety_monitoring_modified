import fs from 'node:fs';
const filename = '03-高保真页面/monitor/service/evaluation-v2.js';
let s = fs.readFileSync(filename,'utf8');
const a=s.indexOf('  function csvCell('), b=s.indexOf('  // ===== 初始化',a);
if(a<0||b<0) throw new Error('Missing exports');
s=s.slice(0,a)+`
  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (/^[=+@\\-\\t\\r]/.test(text)) text = "'" + text;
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
      if (fmt === 'csv') downloadFile('\\ufeff' + [headers].concat(rows).map(function (row) { return row.map(csvCell).join(','); }).join('\\r\\n'),name+'.csv','text/csv;charset=utf-8');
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

`+s.slice(b);
s=s.replace('    exportReports: exportReports','    updateReportCutoff: updateReportCutoff, downloadReportPdf: downloadReportPdf,\n    exportReports: exportReports');
s=s.replace("      '.rf-legend-actions .ant-btn-link{height:auto;padding:0 2px;font-size:12px}'",`      '.rf-legend-actions .ant-btn-link{height:auto;padding:0 2px;font-size:12px}',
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
      '#tab-params .card>div:first-child,#tab-rules .card>div:first-child{flex-wrap:wrap;gap:16px}',
      '#rf-model-wrap .rf-model-table{min-width:1080px}',
      '.ant-tabs{overflow-x:auto;white-space:nowrap}'`);
// Distinguish custom periods in every report list.
s=s.replaceAll("+ r.period + '</td>'", "+ r.period + '<div class=\"text-xs text-[#00000040]\">' + r.periodStart + ' ~ ' + r.periodEnd + '</div></td>'");
// Column alignment is derived from each rendered heading, applied locally only.
s=s.replace('  function init() {',`  function alignTables() {
    var numbers = /^(排名|正常车辆|故障车辆|离线车辆|最终得分|综合得分|测试时长|分值|封顶|单次|次数|累计|本期扣分|指标得分|组内扣分|组得分|涉及车辆数|企业级指标扣分|车辆级指标汇总扣分)/;
    document.querySelectorAll('#tab-rules table,#tab-vehicle table,#tab-enterprise table,#tab-reports table,#modal-mask table').forEach(function (table) {
      Array.from(table.querySelectorAll('thead th')).forEach(function (th,index) {
        var title = th.textContent.trim(), cls = numbers.test(title) ? 'col-num' : (/^(报告编号|规则编号|车辆VIN|车辆编号|指标编码|版本|生成时间|快照时间|生效时间)/.test(title) ? 'col-code' : (title === '操作' ? 'col-action' : ''));
        if (cls) { th.classList.add(cls); table.querySelectorAll('tbody tr').forEach(function (row) { if (row.cells.length === th.parentNode.cells.length && row.cells[index]) row.cells[index].classList.add(cls); }); }
      });
    });
  }
  function init() {`);
s=s.replace('    renderReports();\n  }\n\n  // 暴露', `    renderReports();
    alignTables();
    var alignmentPending = false;
    new MutationObserver(function (records) {
      if (!records.some(function (record) { return record.type === 'childList'; }) || alignmentPending) return;
      alignmentPending = true;
      requestAnimationFrame(function () { alignmentPending = false; alignTables(); });
    }).observe(document.body, { childList: true, subtree: true });
  }

  // 暴露`);
fs.writeFileSync(filename,s);
