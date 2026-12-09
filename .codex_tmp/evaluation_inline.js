tailwind.config={theme:{extend:{colors:{primary:{DEFAULT:'#1677ff',hover:'#4096ff',disabled:'#85a5cc'}}}}}
;

const PAGE_ID='evaluation';
var chartInstances={};
function initChart(id){var dom=document.getElementById(id);if(!dom)return null;if(chartInstances[id])chartInstances[id].dispose();var c=echarts.init(dom);chartInstances[id]=c;return c;}
function resizeAll(){Object.values(chartInstances).forEach(function(c){if(c&&!c.isDisposed())c.resize();});}
window.addEventListener('resize',function(){clearTimeout(window._rt);window._rt=setTimeout(resizeAll,200);});

// ===== 一级分组定义（分值即权重）=====
var scoreGroups=[
  {code:'G2',name:'运行合规',score:35,dim:'vehicle'},
  {code:'G3',name:'交通安全',score:30,dim:'vehicle'},
  {code:'G4',name:'数据质量',score:20,dim:'vehicle'},
  {code:'G5',name:'应急与协同',score:15,dim:'enterprise'}
];
var bonusGroup={code:'G6',name:'加分项',cap:10};
var baseGroup={code:'G1',name:'基础通行合规（原需求参数）'};
var baseGroupWeight={G2:35,G3:30,G4:20,G5:15};

// ===== 统一指标库 =====
// mode: bool 布尔达标 / linear 线性比例 / penalty 累计扣分 / bonus 人工加分
// dim: vehicle 车辆 / enterprise 企业
var indicators=[
  // --- G1 基础通行合规：原需求参数，权重制 ---
  {code:'P01',group:'G1',name:'是否正确悬挂临时行驶号牌（行驶编码）',dim:'vehicle',mode:'bool',weight:12,stdScore:null,cap:null,enabled:true,mutex:'',source:'临牌发放记录+实时时间',auto:'全自动',param:'临牌有效期与行驶编码校验',rules:[]},
  {code:'P02',group:'G1',name:'是否在网联测试范围内行驶',dim:'vehicle',mode:'bool',weight:11,stdScore:null,cap:null,enabled:true,mutex:'P02-R01',source:'实时位置+电子围栏',auto:'全自动',param:'以审批划定运营区域为准',rules:[]},
  {code:'P03',group:'G1',name:'是否避开高峰时段（高峰时段定义时间）',dim:'vehicle',mode:'bool',weight:11,stdScore:null,cap:null,enabled:true,mutex:'P03-R01',source:'申请时段限制+实时时间',auto:'全自动',param:'高峰时段：07:30-09:30、17:30-19:30（可配置）',rules:[]},
  {code:'P04',group:'G1',name:'是否避开重大节日',dim:'vehicle',mode:'bool',weight:10,stdScore:null,cap:null,enabled:true,mutex:'',source:'节假日日历',auto:'全自动',param:'重大节日日历可配置',rules:[]},
  {code:'P05',group:'G1',name:'是否避开重大安保活动',dim:'vehicle',mode:'bool',weight:10,stdScore:null,cap:null,enabled:true,mutex:'P05-R01',source:'安保活动配置',auto:'全自动',param:'安保活动清单与管控范围可配置',rules:[]},
  {code:'P06',group:'G1',name:'是否避开管控路段（路段起始地点）',dim:'vehicle',mode:'bool',weight:12,stdScore:null,cap:null,enabled:true,mutex:'P06-R01',source:'管控路段配置+实时位置',auto:'全自动',param:'管控路段起止地点可配置',rules:[]},
  {code:'P07',group:'G1',name:'网联测试车是否在规定道路行驶',dim:'vehicle',mode:'bool',weight:12,stdScore:null,cap:null,enabled:true,mutex:'P07-R02',source:'轨迹+获批道路清单',auto:'全自动',param:'以准入申请关联的获批道路清单为准',rules:[]},
  {code:'P08',group:'G1',name:'网联测试车是否遇到行人减速',dim:'vehicle',mode:'bool',weight:11,stdScore:null,cap:null,enabled:false,mutex:'',source:'车端急减速事件',auto:'暂不采集',param:'',rules:[]},
  {code:'P09',group:'G1',name:'网联测试车发生事故时是否有安全员进行正确处理',dim:'vehicle',mode:'bool',weight:11,stdScore:null,cap:null,enabled:false,mutex:'',source:'事故审核记录',auto:'暂不采集',param:'',rules:[]},
  // --- G2 运行合规：评分办法扣分制 ---
  {code:'R01',group:'G2',name:'电子围栏遵守',dim:'vehicle',mode:'penalty',weight:0,stdScore:15,cap:15,enabled:true,mutex:'P02,P03,P05,P06',source:'实时位置+电子围栏+审批运营区域',auto:'全自动',param:'以审批划定的运营区域、禁行区、运营时段为准',rules:[
    {caseName:'驶出审批划定的运营区域',unit:'车次',points:2},
    {caseName:'闯入系统标记的禁行区（步行街、学校限时禁入路段等）',unit:'车次',points:5},
    {caseName:'在系统设定的非运营时段擅自上路',unit:'车次',points:3}
  ]},
  {code:'R02',group:'G2',name:'路线与停靠合规',dim:'vehicle',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:true,mutex:'P07',source:'轨迹+申报路线+停靠区域',auto:'全自动',param:'非允许停靠区域判定：车速持续低于5km/h且静止超过5分钟',rules:[
    {caseName:'未按申报的固定路线行驶',unit:'车次',points:1},
    {caseName:'非允许停靠区域低速静止超5分钟，经视频核实',unit:'起',points:2},
    {caseName:'公共车道无故停滞，被交警通报或视频巡查发现',unit:'起',points:2}
  ]},
  {code:'R03',group:'G2',name:'远程安全员在岗',dim:'enterprise',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:true,mutex:'',source:'在岗确认弹窗+接管请求+故障告警',auto:'平台记录',param:'每15分钟一次在岗确认；接管请求或故障告警后3分钟内响应',rules:[
    {caseName:'连续2次（30分钟）未确认在岗，视为脱岗',unit:'次',points:2},
    {caseName:'车辆发出远程接管请求或故障告警后超3分钟未响应',unit:'次',points:3}
  ]},
  // --- G3 交通安全 ---
  {code:'R04',group:'G3',name:'交通违法行为',dim:'vehicle',mode:'penalty',weight:0,stdScore:15,cap:15,enabled:true,mutex:'',source:'交管部门确认的违法记录',auto:'外部导入',param:'电子警察抓拍、交警现场处罚、人工审核平台推送画面',rules:[
    {caseName:'一般违法（不按导向车道、压线等）',unit:'起',points:3},
    {caseName:'严重违法（闯红灯、逆行、不礼让行人、超速等）',unit:'起',points:5}
  ]},
  {code:'R05',group:'G3',name:'交通事故',dim:'vehicle',mode:'penalty',weight:0,stdScore:15,cap:15,enabled:true,mutex:'',source:'道路交通事故认定书',auto:'外部导入',param:'以交管部门出具的事故认定书为准',rules:[
    {caseName:'负次要责任',unit:'起',points:3},
    {caseName:'负同等责任',unit:'起',points:5},
    {caseName:'负主要或全部责任的轻微事故（仅财产损失）',unit:'起',points:10},
    {caseName:'负主要或全部责任的一般伤人事故',unit:'起',points:15}
  ]},
  // --- G4 数据质量 ---
  {code:'R06',group:'G4',name:'数据上报合规',dim:'vehicle',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:true,mutex:'',source:'车载终端数据链路',auto:'全自动',param:'关键数据定位、状态等',rules:[
    {caseName:'定位、状态等关键数据中断或延迟上报超过10分钟',unit:'车次',points:1},
    {caseName:'故意篡改或恶意漏传关键数据',unit:'次',points:5}
  ]},
  {code:'R07',group:'G4',name:'设备在线及完好',dim:'vehicle',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:true,mutex:'',source:'视频在线状态+传感器故障告警',auto:'全自动',param:'离线率按运营时段内企业车辆统计',rules:[
    {caseName:'车内/外摄像头离线率 > 3%',unit:'次',points:3},
    {caseName:'车内/外摄像头离线率 > 5%',unit:'次',points:6},
    {caseName:'车内/外摄像头离线率 > 10%',unit:'次',points:10},
    {caseName:'主传感器（激光雷达、毫米波雷达等）故障超24小时未修复仍运营',unit:'车',points:2}
  ]},
  // --- G5 应急与协同 ---
  {code:'R08',group:'G5',name:'事件处置响应',dim:'enterprise',mode:'penalty',weight:0,stdScore:8,cap:8,enabled:true,mutex:'',source:'异常事件处置记录',auto:'平台记录',param:'夜间22:00—次日6:00及雨雪冰冻等恶劣天气放宽至50分钟',rules:[
    {caseName:'5分钟内未通过平台首次响应（确认/申请协助）',unit:'起',points:3},
    {caseName:'需现场处理的，30分钟内未抵达现场',unit:'起',points:5},
    {caseName:'因处置不力导致负面舆情或大面积拥堵',unit:'起',points:5}
  ]},
  {code:'R09',group:'G5',name:'配合监管指令',dim:'enterprise',mode:'penalty',weight:0,stdScore:7,cap:7,enabled:true,mutex:'',source:'监管指令下发与回传记录',auto:'平台记录',param:'保障任务、交通管制限行、临时停运等指令',rules:[
    {caseName:'不执行或明显拖延监管指令',unit:'次',points:5},
    {caseName:'执行但未在15分钟内确认并按时反馈',unit:'次',points:2}
  ]},
  // --- G6 加分项 ---
  {code:'B01',group:'G6',name:'主动报告系统漏洞或安全缺陷并被采纳',dim:'enterprise',mode:'bonus',weight:0,stdScore:null,cap:2,enabled:true,mutex:'',source:'人工申报+审核',auto:'人工录入',param:'',rules:[{caseName:'报告漏洞/缺陷被采纳',unit:'条',points:2}]},
  {code:'B02',group:'G6',name:'利用车辆行驶记录协助侦办治安或刑事案件',dim:'enterprise',mode:'bonus',weight:0,stdScore:null,cap:2,enabled:true,mutex:'',source:'人工申报+审核',auto:'人工录入',param:'',rules:[{caseName:'协助公安机关侦办案件',unit:'条',points:2}]},
  {code:'B03',group:'G6',name:'重大活动应急保障中表现突出',dim:'enterprise',mode:'bonus',weight:0,stdScore:null,cap:3,enabled:true,mutex:'',source:'人工申报+审核',auto:'人工录入',param:'',rules:[{caseName:'重大活动应急保障表现突出',unit:'次',points:3}]},
  {code:'B04',group:'G6',name:'自然年内连续两月满分',dim:'enterprise',mode:'bonus',weight:0,stdScore:null,cap:2,enabled:true,mutex:'',source:'月度评估结果',auto:'全自动',param:'',rules:[{caseName:'连续两月评估满分',unit:'次',points:2}]},
  // --- 原扩展指标（保留，默认停用，避免与评分办法重复计分）---
  {code:'P10',group:'G4',name:'车辆在线率',dim:'vehicle',mode:'linear',weight:0,stdScore:10,cap:null,enabled:false,mutex:'R07',source:'车端心跳记录',auto:'全自动',param:'≥95%满分，每降1%扣权重×0.05',rules:[]},
  {code:'P11',group:'G4',name:'车辆故障率',dim:'vehicle',mode:'linear',weight:0,stdScore:10,cap:null,enabled:false,mutex:'R07',source:'故障记录',auto:'全自动',param:'≤5%满分，每增1%扣权重×0.1',rules:[]},
  {code:'P12',group:'G2',name:'电子围栏越界次数',dim:'vehicle',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:false,mutex:'R01',source:'告警记录',auto:'全自动',param:'',rules:[{caseName:'越界1次',unit:'次',points:5},{caseName:'越界2次及以上',unit:'次',points:10}]},
  {code:'P13',group:'G2',name:'超速次数',dim:'vehicle',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:false,mutex:'R04',source:'告警记录',auto:'全自动',param:'',rules:[{caseName:'超速1次',unit:'次',points:5},{caseName:'超速2次及以上',unit:'次',points:10}]},
  {code:'P14',group:'G2',name:'安全员脱岗次数',dim:'enterprise',mode:'penalty',weight:0,stdScore:10,cap:10,enabled:false,mutex:'R03',source:'告警记录',auto:'全自动',param:'',rules:[{caseName:'脱岗1次',unit:'次',points:5}]},
  {code:'P15',group:'G4',name:'测试报告按时提交',dim:'vehicle',mode:'bool',weight:0,stdScore:10,cap:null,enabled:false,mutex:'',source:'报告上报记录',auto:'全自动',param:'',rules:[]}
];

function defaultWeightConfig(){
  var enabled=indicators.filter(function(i){return i.group==='G1'&&i.enabled});
  var base=Math.floor(100/enabled.length);
  var remainder=100-base*enabled.length;
  var cfg={};
  enabled.forEach(function(ind,idx){cfg[ind.code]=idx<remainder?base+1:base;});
  return cfg;
}

// ===== 评估规则（双计分口径）=====
var rulesData=[
  {id:'RUL-001',name:'2026年Q2测试车辆评估规则',scoringMode:'penalty',vehicleType:'测试车辆',periodType:'季度',effectiveStart:'2026-04-01',effectiveEnd:'2026-06-30',groupScores:{G2:35,G3:30,G4:20,G5:15},bonusCap:10,weightConfig:{},wn:0.7,wf:0.3,levels:{excellent:90,good:75,pass:60},schedule:'每月1日 02:00',version:'V2.1',status:'生效中',versions:[{version:'V2.0',time:'2026-01-01',groupScores:{G2:35,G3:30,G4:20,G5:15},bonusCap:10,levels:{excellent:90,good:75,pass:60}},{version:'V1.0',time:'2025-10-01',groupScores:{G2:35,G3:30,G4:20,G5:15},bonusCap:10,levels:{excellent:90,good:75,pass:60}}]},
  {id:'RUL-002',name:'2026年Q1测试车辆评估规则',scoringMode:'penalty',vehicleType:'测试车辆',periodType:'季度',effectiveStart:'2026-01-01',effectiveEnd:'2026-03-31',groupScores:{G2:35,G3:30,G4:20,G5:15},bonusCap:10,weightConfig:{},wn:0.7,wf:0.3,levels:{excellent:90,good:75,pass:60},schedule:'每月1日 02:00',version:'V2.0',status:'已过期',versions:[{version:'V1.0',time:'2025-10-01',groupScores:{G2:35,G3:30,G4:20,G5:15},bonusCap:10,levels:{excellent:90,good:75,pass:60}}]},
  {id:'RUL-003',name:'2026年度商业化试点车辆评估规则',scoringMode:'weight',vehicleType:'商业化试点车辆',periodType:'年度',effectiveStart:'2026-01-01',effectiveEnd:'2026-12-31',groupScores:{},bonusCap:10,weightConfig:{P01:12,P02:11,P03:11,P04:10,P05:10,P06:12,P07:12,P08:11,P09:11},wn:0.7,wf:0.3,levels:{excellent:90,good:75,pass:60},schedule:'每年1月1日 02:00',version:'V1.0',status:'生效中',versions:[]}
];

// ===== 业务参数（原需求中的可配置参数）=====
var bizParams={
  highSeason:'07:30-09:30、17:30-19:30',
  holidays:'元旦、春节、清明节、劳动节、端午节、中秋节、国庆节',
  securityEvents:'全国两会、城市马拉松、大型会展等安保活动（按活动日历配置）',
  controlRoads:'樊城区长虹路（起点：长虹桥北，终点：人民广场）；襄城区檀溪路（起点：檀溪路口，终点：市图书馆）',
  allowedRoads:'以准入申请关联的获批道路清单为准'
};

var levelCriteria=[
  {range:'90~100',level:'优秀',color:'#52c41a',tag:'ant-tag-success',desc:'各项指标表现优异，无重大违规，可作为标杆示范'},
  {range:'75~89',level:'良好',color:'#1677ff',tag:'ant-tag-processing',desc:'整体表现良好，个别指标有改进空间，需持续关注'},
  {range:'60~74',level:'合格',color:'#fa8c16',tag:'ant-tag-warning',desc:'基本满足合规要求，部分指标需整改提升，建议限期改进'},
  {range:'0~59',level:'不合格',color:'#f5222d',tag:'ant-tag-error',desc:'存在严重违规或多项指标不达标，须立即整改，暂停相关业务直至复评合格'}
];

function getLevel(score){
  if(score>=90)return'优秀';if(score>=75)return'良好';if(score>=60)return'合格';return'不合格';
}
function levelTag(lv){
  var m={'优秀':'ant-tag-success','良好':'ant-tag-processing','合格':'ant-tag-warning','不合格':'ant-tag-error'};
  return '<span class="ant-tag '+(m[lv]||'ant-tag-default')+'">'+lv+'</span>';
}

var enterprises=['A公司','Q公司','R公司','B公司','C公司','I公司','J公司','P公司','G公司','S公司'];
var plates=['鄂F·A1234','鄂F·B5678','鄂F·C3456','鄂F·D7890','鄂F·E9012','鄂F·F4567','鄂F·G8901','鄂F·H2345','鄂F·I6789','鄂F·J0123'];
var vins=['LSVAA4189N2000001','LSVAA4189N2000002','LSVAA4189N2000003','LSVAA4189N2000004','LSVAA4189N2000005','LSVAA4189N2000006','LSVAA4189N2000007','LSVAA4189N2000008','LSVAA4189N2000009','LSVAA4189N2000010'];

function det(seed){var x=Math.sin(seed*12.9898)*43758.5453;return x-Math.floor(x);}
function round1(n){return Math.round(n*10)/10;}
function groupName(code){for(var i=0;i<scoreGroups.length;i++){if(scoreGroups[i].code===code)return scoreGroups[i].name;}return code==='G1'?baseGroup.name:(code==='G6'?bonusGroup.name:code);}

var vehiclePenaltyPool=[
  {group:'G2',code:'R01',name:'电子围栏遵守',caseName:'驶出审批划定的运营区域',unit:'车次',points:2,evidence:'围栏越界事件'},
  {group:'G2',code:'R01',name:'电子围栏遵守',caseName:'闯入系统标记的禁行区',unit:'车次',points:5,evidence:'禁行区告警'},
  {group:'G2',code:'R01',name:'电子围栏遵守',caseName:'非运营时段擅自上路',unit:'车次',points:3,evidence:'时段合规告警'},
  {group:'G2',code:'R02',name:'路线与停靠合规',caseName:'未按申报固定路线行驶',unit:'车次',points:1,evidence:'轨迹偏离记录'},
  {group:'G2',code:'R02',name:'路线与停靠合规',caseName:'非允许停靠区域低速静止超5分钟',unit:'起',points:2,evidence:'异常停靠告警+视频复核'},
  {group:'G3',code:'R04',name:'交通违法行为',caseName:'一般违法（不按导向车道、压线等）',unit:'起',points:3,evidence:'交管违法记录'},
  {group:'G3',code:'R04',name:'交通违法行为',caseName:'严重违法（闯红灯、逆行、不礼让行人、超速等）',unit:'起',points:5,evidence:'交管违法记录'},
  {group:'G3',code:'R05',name:'交通事故',caseName:'负次要责任',unit:'起',points:3,evidence:'事故认定书'},
  {group:'G3',code:'R05',name:'交通事故',caseName:'负同等责任',unit:'起',points:5,evidence:'事故认定书'},
  {group:'G4',code:'R06',name:'数据上报合规',caseName:'关键数据中断或延迟上报超10分钟',unit:'车次',points:1,evidence:'终端数据中断告警'},
  {group:'G4',code:'R07',name:'设备在线及完好',caseName:'摄像头离线率 > 3%',unit:'次',points:3,evidence:'设备在线统计'},
  {group:'G4',code:'R07',name:'设备在线及完好',caseName:'主传感器故障超24小时未修复仍运营',unit:'车',points:2,evidence:'传感器故障告警'}
];

var enterprisePenaltyPool=[
  {group:'G2',code:'R02',name:'路线与停靠合规',caseName:'企业车辆路线偏离（汇总）',unit:'车次',points:1,evidence:'轨迹偏离汇总'},
  {group:'G2',code:'R03',name:'远程安全员在岗',caseName:'安全员连续30分钟未确认在岗',unit:'次',points:2,evidence:'在岗确认记录'},
  {group:'G3',code:'R04',name:'交通违法行为',caseName:'一般违法（车辆汇总）',unit:'起',points:3,evidence:'交管违法记录'},
  {group:'G4',code:'R06',name:'数据上报合规',caseName:'关键数据中断或延迟（车辆汇总）',unit:'车次',points:1,evidence:'终端数据中断告警'},
  {group:'G4',code:'R07',name:'设备在线及完好',caseName:'摄像头离线率 > 5%',unit:'次',points:6,evidence:'设备在线统计'},
  {group:'G5',code:'R08',name:'事件处置响应',caseName:'5分钟内未首次响应',unit:'起',points:3,evidence:'事件处置记录'},
  {group:'G5',code:'R09',name:'配合监管指令',caseName:'执行但未按时反馈',unit:'次',points:2,evidence:'指令回传记录'}
];
var enterpriseBonusPool=[
  {code:'B01',name:'主动报告系统漏洞或安全缺陷并被采纳',points:2,evidence:'漏洞报告'},
  {code:'B03',name:'重大活动应急保障中表现突出',points:3,evidence:'保障评价'},
  {code:'B04',name:'自然年内连续两月满分',points:2,evidence:'月度评估结果'}
];

var vehicleReports=[];
var vPeriods=['2025年10月','2025年11月','2025年12月','2026年1月','2026年2月','2026年3月','2026年4月'];
var vPeriodRanges=[['2025-10-01','2025-10-31'],['2025-11-01','2025-11-30'],['2025-12-01','2025-12-31'],['2026-01-01','2026-01-31'],['2026-02-01','2026-02-28'],['2026-03-01','2026-03-31'],['2026-04-01','2026-04-30']];

function buildVehicleReport(vi,pi,rule){
  var seed=vi*97+pi*31+11;
  var items=[];
  var pick=1+Math.floor(det(seed)*3);
  for(var k=0;k<pick;k++){
    var p=vehiclePenaltyPool[Math.floor(det(seed+k*17)*vehiclePenaltyPool.length)];
    if(items.some(function(x){return x.code===p.code&&x.caseName===p.caseName;})) continue;
    var cnt=1+Math.floor(det(seed+k*29)*2);
    items.push({group:p.group,code:p.code,name:p.name,caseName:p.caseName,unit:p.unit,count:cnt,unitPoints:p.points,deduct:cnt*p.points,evidence:p.evidence+'（EVT-'+String(vi*100+pi*10+k+1).padStart(4,'0')+'）'});
  }
  var groups=[],totalGroupScore=0,earnedSum=0;
  ['G2','G3','G4'].forEach(function(gc){
    var gScore=rule.groupScores[gc]||0;
    var gDeduct=0;
    items.forEach(function(it){if(it.group===gc)gDeduct+=it.deduct;});
    gDeduct=Math.min(gDeduct,gScore);
    var earned=Math.max(gScore-gDeduct,0);
    groups.push({code:gc,name:groupName(gc),score:gScore,deduct:gDeduct,earned:earned});
    totalGroupScore+=gScore;earnedSum+=earned;
  });
  var score=totalGroupScore?round1(earnedSum/totalGroupScore*100):0;
  return {
    reportId:'VR-'+String(vi*vPeriods.length+pi+1).padStart(4,'0'),
    vin:vins[vi],plate:plates[vi],enterprise:enterprises[vi],
    testDuration:(80+det(seed+3)*90).toFixed(1)+'h',
    ruleId:rule.id,ruleName:rule.name,scoringMode:rule.scoringMode,
    period:vPeriods[pi],periodStart:vPeriodRanges[pi][0],periodEnd:vPeriodRanges[pi][1],
    score:score,level:getLevel(score),genType:'定期生成',
    genTime:vPeriodRanges[pi][1]+' 02:00',
    groups:groups,items:items,bonus:0,totalGroupScore:totalGroupScore,
    ruleSnapshot:{mode:'penalty',groupScores:rule.groupScores,bonusCap:rule.bonusCap,levels:rule.levels,version:rule.version}
  };
}
for(var vi=0;vi<6;vi++){
  for(var pi=0;pi<vPeriods.length;pi++){
    vehicleReports.push(buildVehicleReport(vi,pi,pi<5?rulesData[1]:rulesData[0]));
  }
}

var enterpriseReports=[];
var ePeriods=['2025年Q4','2026年Q1','2026年4月'];
var ePeriodRanges=[['2025-10-01','2025-12-31'],['2026-01-01','2026-03-31'],['2026-04-01','2026-04-30']];

function buildEnterpriseReport(ei,epi,rule){
  var seed=ei*53+epi*71+9;
  var groups=[],items=[];
  ['G2','G3','G4','G5'].forEach(function(gc,gi){
    var gScore=rule.groupScores[gc]||0;
    var gDeduct=0;
    var cntItems=1+Math.floor(det(seed+gi*13)*2);
    for(var k=0;k<cntItems;k++){
      var pool=enterprisePenaltyPool.filter(function(p){return p.group===gc;});
      if(!pool.length) continue;
      var p=pool[Math.floor(det(seed+gi*31+k*7)*pool.length)];
      var cnt=1+Math.floor(det(seed+gi*19+k*23)*2);
      var deduct=Math.min(p.points*cnt,gScore-gDeduct);
      if(deduct<=0) continue;
      items.push({group:gc,code:p.code,name:p.name,caseName:p.caseName,unit:p.unit,count:cnt,unitPoints:p.points,deduct:deduct,evidence:p.evidence+'（汇总）'});
      gDeduct+=deduct;
    }
    groups.push({code:gc,name:groupName(gc),score:gScore,deduct:gDeduct,earned:Math.max(gScore-gDeduct,0)});
  });
  var bonusItems=[],bonus=0;
  var bonusCnt=Math.floor(det(seed+5)*3);
  for(var b=0;b<bonusCnt;b++){
    var bp=enterpriseBonusPool[Math.floor(det(seed+41+b*11)*enterpriseBonusPool.length)];
    if(bonusItems.some(function(x){return x.code===bp.code;})) continue;
    var bpv=Math.min(bp.points,rule.bonusCap-bonus);
    if(bpv<=0) break;
    bonusItems.push({code:bp.code,name:bp.name,points:bpv,evidence:bp.evidence});
    bonus+=bpv;
  }
  var baseScore=groups.reduce(function(s,g){return s+g.earned;},0);
  var score=Math.min(Math.max(round1(baseScore+bonus),1),100);
  var normalCnt=8+Math.floor(det(seed+2)*18);
  var faultCnt=Math.floor(det(seed+4)*5);
  var offlineCnt=Math.floor(det(seed+6)*3);
  var vehicles=[];
  var vCount=3+Math.floor(det(seed+8)*3);
  for(var vi2=0;vi2<vCount;vi2++){
    var vseed=seed+vi2*37+3;
    var vscore=round1(62+det(vseed)*34);
    vehicles.push({vin:'LSVAA4189N20'+String(ei*10+vi2+1).padStart(5,'0'),plate:plates[(ei+vi2)%plates.length],testDuration:(60+det(vseed+1)*100).toFixed(1)+'h',score:vscore,status:vscore>=85?'正常':(vscore>=70?'故障':'离线')});
  }
  var avgNormal=0,normalSum=0,normalCount=0;
  vehicles.forEach(function(v){if(v.status==='正常'){normalSum+=v.score;normalCount++;}});
  avgNormal=normalCount?round1(normalSum/normalCount):0;
  return {
    reportId:'ER-'+String(ei*ePeriods.length+epi+1).padStart(4,'0'),
    name:enterprises[ei],ruleId:rule.id,ruleName:rule.name,scoringMode:rule.scoringMode,
    period:ePeriods[epi],periodStart:ePeriodRanges[epi][0],periodEnd:ePeriodRanges[epi][1],
    normalCnt:normalCnt,faultCnt:faultCnt,offlineCnt:offlineCnt,avgNormal:avgNormal,
    score:score,level:getLevel(score),genType:'定期生成',genTime:ePeriodRanges[epi][1]+' 02:00',
    rank:0,groups:groups,items:items,bonusItems:bonusItems,bonus:bonus,vehicles:vehicles,
    ruleSnapshot:{mode:'penalty',groupScores:rule.groupScores,bonusCap:rule.bonusCap,levels:rule.levels,version:rule.version}
  };
}
for(var ei=0;ei<8;ei++){
  for(var epi=0;epi<ePeriods.length;epi++){
    enterpriseReports.push(buildEnterpriseReport(ei,epi,epi<2?rulesData[1]:rulesData[0]));
  }
}
function recalcEnterpriseRanks(){
  var groups={};
  enterpriseReports.forEach(function(r){r.rank=0;(groups[r.period]=groups[r.period]||[]).push(r);});
  Object.keys(groups).forEach(function(k){
    groups[k].sort(function(a,b){return b.score-a.score;});
    groups[k].forEach(function(r,i){r.rank=i+1;});
  });
}
recalcEnterpriseRanks();

function switchTab(el,tabId){
  document.querySelectorAll('.ant-tab').forEach(function(t){t.classList.remove('active')});
  el.classList.add('active');
  ['tab-params','tab-rules','tab-vehicle','tab-enterprise','tab-reports'].forEach(function(id){
    document.getElementById(id).style.display=id===tabId?'':'none'
  });
  setTimeout(resizeAll,150);
}

// ========== 评估参数配置 ==========
function renderParams(){
  var enabledCount=indicators.filter(function(i){return i.enabled}).length;
  var totalScore=scoreGroups.reduce(function(s,g){return s+g.score;},0);
  var html='<div class="card mb-4"><div class="flex justify-between items-start gap-4"><div><h4 class="text-sm font-semibold text-[#000000d9]">指标计分说明</h4><p class="text-xs text-[#00000073] mt-1 leading-relaxed">评估参数同时服务两种计分口径：权重制（原需求参数，指标权重合计 100）与扣分制（评分办法，一级分组分值合计 100，二级指标按次数扣分）。指标启停与参数变更仅影响后续评估周期，历史评估结果保持不变。</p></div><button class="ant-btn ant-btn-sm shrink-0" onclick="openBizParams()">业务参数配置</button></div></div>';
  html+='<div class="card mb-4"><h4 class="text-sm font-semibold text-[#000000d9] mb-3">一级分组分值（权重）配置</h4>';
  html+='<div class="group-weight-grid">';
  scoreGroups.forEach(function(g){
    html+='<div class="group-weight-card"><div class="gw-name"><span>'+g.name+'（'+g.code+'）</span><span class="text-xs text-[#00000040]">'+g.dim+'</span></div><input class="gw-input" type="number" min="0" max="100" value="'+g.score+'" onchange="updateGroupScore(\''+g.code+'\',this.value)"><div class="text-xs text-[#00000073] mt-1">该分组在总分中的权重</div></div>';
  });
  html+='<div class="group-weight-total"><div class="text-xs text-[#00000073]">分组分值合计</div><div class="text-2xl font-bold" style="color:'+(totalScore===100?'#52c41a':'#ff4d4f')+'">'+totalScore+'</div><div class="text-xs text-[#00000073]">须等于 100 分</div></div>';
  html+='</div>';
  html+='<div class="summary-strip mt-3"><span>加分项上限 <b>'+bonusGroup.cap+'</b> 分</span><span>启用指标 <b>'+enabledCount+'</b> / '+indicators.length+'</span><span>单项扣分封顶：默认取原始标准分值，可按指标覆盖</span></div></div>';
  html+='<div class="card"><div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">指标库</h4><span class="text-xs text-[#00000073]">按一级分组展示 | 支持启用停用与参数编辑</span></div>';
  html+='<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>指标编码</th><th>指标名称（需求原文）</th><th>计分方式</th><th>原始分值/权重</th><th>扣分细则</th><th>适用维度</th><th>互斥组</th><th>状态</th><th>操作</th></tr></thead><tbody>';
  ['G1','G2','G3','G4','G5','G6'].forEach(function(gc){
    var list=indicators.filter(function(i){return i.group===gc;});
    if(!list.length) return;
    var g=scoreGroups.filter(function(x){return x.code===gc;})[0];
    html+='<tr class="group-row"><td colspan="9">'+groupName(gc)+'（'+gc+'）'+(gc==='G6'?' · 加分上限 '+bonusGroup.cap+' 分':(g?' · 分值 '+g.score+' 分':' · 权重制指标组'))+'</td></tr>';
    list.forEach(function(i){
      html+='<tr><td>'+i.code+'</td><td class="font-medium">'+i.name+'</td><td>'+modeLabel(i.mode)+'</td><td>'+(i.group==='G1'?('权重 '+i.weight):(i.stdScore!==null?('原始 '+i.stdScore+' 分'):'-'))+'</td><td><div class="penalty-list">'+(i.rules.length?i.rules.map(function(r){return '<div class="pl-item"><span>'+r.caseName+'（'+r.unit+'）</span><span class="pl-points">'+(i.mode==='bonus'?'+':'−')+r.points+'分</span></div>';}).join(''):'<span class="text-[#00000040]">按权重/布尔计分</span>')+'</div></td><td>'+i.dim+'</td><td class="text-xs">'+(i.mutex||'-')+'</td><td class="flex items-center gap-2"><label class="toggle-switch"><input type="checkbox" '+(i.enabled?'checked':'')+' onchange="toggleIndicator(\''+i.code+'\',this.checked)"><span class="toggle-slider"></span></label>'+(i.enabled?'<span class="ant-tag ant-tag-success">启用</span>':'<span class="ant-tag ant-tag-default">停用</span>')+'</td><td><button class="ant-btn-link" onclick="openIndicatorEdit(\''+i.code+'\')">编辑</button></td></tr>';
    });
  });
  html+='</tbody></table></div></div>';
  html+='<div class="mt-3"><button class="ant-btn ant-btn-primary" onclick="saveParams()">保存配置</button></div></div>';
  document.getElementById('tab-params').innerHTML=html;
}
function modeLabel(m){return {bool:'布尔达标',linear:'线性比例',penalty:'累计扣分',bonus:'人工加分'}[m]||m;}
function updateGroupScore(code,val){
  var g=scoreGroups.filter(function(x){return x.code===code;})[0];
  if(g){g.score=Math.max(0,Math.min(100,parseInt(val)||0));}
  renderParams();
}
function toggleIndicator(code,checked){var ind=indicators.find(function(i){return i.code===code});if(ind){ind.enabled=checked;renderParams();}}
function saveParams(){
  var total=scoreGroups.reduce(function(s,g){return s+g.score;},0);
  if(total!==100){alert('一级分组分值合计必须等于 100，当前合计：'+total);return;}
  alert('评估参数已保存，变更仅影响后续评估周期');
}
function openIndicatorEdit(code){
  var i=indicators.find(function(x){return x.code===code});if(!i)return;
  var html='<div class="ant-form-item"><div class="ant-form-label">指标编码</div><div class="ant-form-control"><input class="ant-input" value="'+i.code+'" disabled></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">指标名称（需求原文）</div><div class="ant-form-control"><input class="ant-input" value="'+i.name+'" disabled></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">所属分组</div><div class="ant-form-control"><input class="ant-input" value="'+groupName(i.group)+'" disabled></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">适用维度</div><div class="ant-form-control"><select class="ant-input" id="ind-dim"><option value="vehicle" '+(i.dim==='vehicle'?'selected':'')+'>车辆</option><option value="enterprise" '+(i.dim==='enterprise'?'selected':'')+'>企业</option></select></div></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">计分方式</div><div class="ant-form-control"><input class="ant-input" value="'+modeLabel(i.mode)+'" disabled></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">'+(i.group==='G1'?'默认权重':'原始标准分值')+'</div><div class="ant-form-control"><input class="ant-input" id="ind-score" type="number" value="'+(i.group==='G1'?i.weight:(i.stdScore===null?'':i.stdScore))+'" '+(i.mode==='bool'?'disabled':'')+'></div></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">单项扣分封顶</div><div class="ant-form-control"><input class="ant-input" id="ind-cap" type="number" value="'+(i.cap===null?'':i.cap)+'" placeholder="留空表示不单设封顶"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">互斥组</div><div class="ant-form-control"><input class="ant-input" id="ind-mutex" value="'+(i.mutex||'')+'" placeholder="同组指标只启用其一"></div></div></div>';
  if(i.rules.length){
    html+='<h4 class="text-sm font-semibold mt-3 mb-2">扣分细则</h4>';
    html+='<table class="ant-table"><thead><tr><th>扣分情形</th><th>单位</th><th>分值</th></tr></thead><tbody>';
    i.rules.forEach(function(r,idx){html+='<tr><td class="text-xs">'+r.caseName+'</td><td>'+r.unit+'</td><td><input class="ant-input rule-points" data-idx="'+idx+'" type="number" value="'+r.points+'" style="width:80px"></td></tr>';});
    html+='</tbody></table>';
  }
  if(i.group==='G1'){html+='<p class="text-xs text-[#00000040] mt-3">原需求参数：权重制规则使用该权重；扣分制规则下与评分办法重叠的条目默认停用，避免重复计分。</p>';}
  openModal('指标参数编辑 - '+i.code,html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitIndicatorEdit(\''+i.code+'\')">保存</button>'});
}
function submitIndicatorEdit(code){
  var i=indicators.find(function(x){return x.code===code});if(!i)return;
  var dim=document.getElementById('ind-dim').value;
  var scoreVal=document.getElementById('ind-score').value;
  var capVal=document.getElementById('ind-cap').value;
  var mutex=document.getElementById('ind-mutex').value;
  if(i.group==='G1'){i.weight=parseInt(scoreVal)||0;}else{i.stdScore=scoreVal===''?null:parseInt(scoreVal);}
  i.cap=capVal===''?null:parseInt(capVal);
  i.dim=dim;i.mutex=mutex;
  document.querySelectorAll('.rule-points').forEach(function(inp){var idx=parseInt(inp.getAttribute('data-idx'));if(i.rules[idx])i.rules[idx].points=parseInt(inp.value)||0;});
  closeModal();renderParams();
}
function openBizParams(){
  var html='<div class="ant-form-item"><div class="ant-form-label">高峰时段</div><div class="ant-form-control"><input class="ant-input" id="bp-high" value="'+bizParams.highSeason+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">重大节日</div><div class="ant-form-control"><input class="ant-input" id="bp-holiday" value="'+bizParams.holidays+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">重大安保活动</div><div class="ant-form-control"><input class="ant-input" id="bp-security" value="'+bizParams.securityEvents+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">管控路段（起止地点）</div><div class="ant-form-control"><textarea class="ant-input" id="bp-control" style="height:60px;padding:8px 12px">'+bizParams.controlRoads+'</textarea></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">规定道路清单</div><div class="ant-form-control"><textarea class="ant-input" id="bp-allowed" style="height:60px;padding:8px 12px">'+bizParams.allowedRoads+'</textarea></div></div>';
  openModal('业务参数配置',html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitBizParams()">保存</button>'});
}
function submitBizParams(){
  bizParams.highSeason=document.getElementById('bp-high').value;
  bizParams.holidays=document.getElementById('bp-holiday').value;
  bizParams.securityEvents=document.getElementById('bp-security').value;
  bizParams.controlRoads=document.getElementById('bp-control').value;
  bizParams.allowedRoads=document.getElementById('bp-allowed').value;
  closeModal();renderParams();
}

// ========== 评估规则配置 ==========
function modeBadge(mode){return mode==='penalty'?'<span class="mode-badge mode-penalty">扣分制</span>':'<span class="mode-badge mode-weight">权重制</span>';}
function renderRules(){
  var html='<div class="card"><div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">规则列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openNewRuleModal()">+ 新建规则</button></div>';
  html+='<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>规则编号</th><th>规则名称</th><th>计分口径</th><th>适用对象</th><th>周期类型</th><th>生效时间</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>';
  rulesData.forEach(function(r){
    html+='<tr><td>'+r.id+'</td><td class="font-medium">'+r.name+'</td><td>'+modeBadge(r.scoringMode)+'</td><td>'+r.vehicleType+'</td><td>'+r.periodType+'</td><td class="text-xs">'+r.effectiveStart+' ~ '+r.effectiveEnd+'</td><td>'+r.version+'</td><td>'+(r.status==='生效中'?'<span class="ant-tag ant-tag-success">生效中</span>':'<span class="ant-tag ant-tag-default">已过期</span>')+'</td><td class="flex gap-1"><button class="ant-btn-link" onclick="openRuleDetail(\''+r.id+'\')">查看配置</button><button class="ant-btn-link" onclick="openEditRuleModal(\''+r.id+'\')">编辑</button><button class="ant-btn-link" onclick="openVersionHistory(\''+r.id+'\')">版本历史</button><button class="ant-btn-link" onclick="copyRule(\''+r.id+'\')">复制</button></td></tr>';
  });
  html+='</tbody></table></div></div></div>';
  document.getElementById('tab-rules').innerHTML=html;
}
function openNewRuleModal(){openRuleForm(null);}
function openEditRuleModal(ruleId){var rule=rulesData.find(function(r){return r.id===ruleId});if(!rule)return;openRuleForm(rule);}
function openRuleForm(rule){
  var isEdit=!!rule;
  var mode=rule?rule.scoringMode:'penalty';
  var html='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>规则名称</div><div class="ant-form-control"><input class="ant-input" id="rule-name" value="'+(rule?rule.name:'')+'" placeholder="如：2026年Q3评估规则"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>计分口径</div><div class="ant-form-control"><select class="ant-input" id="rule-mode" onchange="toggleRuleModeFields()"><option value="penalty" '+(mode==='penalty'?'selected':'')+'>扣分制（评分办法）</option><option value="weight" '+(mode==='weight'?'selected':'')+'>权重制（原需求）</option></select></div></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">适用对象</div><div class="ant-form-control"><select class="ant-input" id="rule-vehicle">'+['测试车辆','示范应用车辆','商业化试点车辆'].map(function(t){return '<option '+(rule&&rule.vehicleType===t?'selected':'')+'>'+t+'</option>';}).join('')+'</select></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">周期类型</div><div class="ant-form-control"><select class="ant-input" id="rule-period">'+['月度','季度','年度'].map(function(t){return '<option '+(rule&&rule.periodType===t?'selected':'')+'>'+t+'</option>';}).join('')+'</select></div></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">生效开始</div><div class="ant-form-control"><input class="ant-input" id="rule-start" type="date" value="'+(rule?rule.effectiveStart:'2026-07-01')+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">生效结束</div><div class="ant-form-control"><input class="ant-input" id="rule-end" type="date" value="'+(rule?rule.effectiveEnd:'2026-09-30')+'"></div></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label">定期生成调度</div><div class="ant-form-control"><input class="ant-input" id="rule-schedule" value="'+(rule?rule.schedule:'每月1日 02:00')+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">状态</div><div class="ant-form-control"><select class="ant-input" id="rule-status"><option '+(rule&&rule.status==='生效中'?'selected':'')+'>生效中</option><option '+(rule&&rule.status==='已过期'?'selected':'')+'>已过期</option></select></div></div></div>';

  html+='<div id="rule-penalty-block">';
  html+='<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2">一级分组分值（权重）分配</h4>';
  html+='<table class="ant-table"><thead><tr><th>一级分组</th><th>分值（权重）</th><th>说明</th></tr></thead><tbody>';
  scoreGroups.forEach(function(g){
    var val=rule&&rule.groupScores&&rule.groupScores[g.code]!==undefined?rule.groupScores[g.code]:g.score;
    html+='<tr><td>'+g.name+'（'+g.code+'）</td><td><input class="ant-input rule-group-score" data-code="'+g.code+'" type="number" min="0" max="100" value="'+val+'" style="width:100px" oninput="updateRuleTotals()"></td><td class="text-xs text-[#00000073]">二级指标扣分细则不随分组权重缩放</td></tr>';
  });
  html+='</tbody></table><p class="text-xs text-[#00000073] mt-2">分组分值合计：<b id="rule-group-total">100</b>（须等于 100）</p>';
  html+='<div class="grid grid-cols-2 gap-4 mt-3"><div class="ant-form-item"><div class="ant-form-label">加分项上限</div><div class="ant-form-control"><input class="ant-input" id="rule-bonus" type="number" min="0" max="20" value="'+(rule&&rule.bonusCap!==undefined?rule.bonusCap:10)+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">总分规则</div><div class="ant-form-control"><input class="ant-input" value="各组得分相加 + 加分，封顶 100" disabled></div></div></div>';
  html+='</div>';

  html+='<div id="rule-weight-block" style="display:none">';
  html+='<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2">指标权重配置（G1 基础通行合规）</h4>';
  html+='<table class="ant-table"><thead><tr><th>指标名称</th><th>权重(1-100)</th></tr></thead><tbody>';
  indicators.filter(function(i){return i.group==='G1';}).forEach(function(i){
    var val=rule&&rule.weightConfig&&rule.weightConfig[i.code]!==undefined?rule.weightConfig[i.code]:i.weight;
    html+='<tr><td>'+i.name+'（'+i.code+'）</td><td><input class="ant-input rule-weight" data-code="'+i.code+'" type="number" min="0" max="100" value="'+val+'" style="width:100px" oninput="updateRuleTotals()"></td></tr>';
  });
  html+='</tbody></table><p class="text-xs text-[#00000073] mt-2">指标权重合计：<b id="rule-weight-total">100</b>（须等于 100）</p>';
  html+='<div class="grid grid-cols-2 gap-4 mt-3"><div class="ant-form-item"><div class="ant-form-label">正常车辆 Wn</div><div class="ant-form-control"><input class="ant-input" id="rule-wn" type="number" step="0.1" value="'+(rule?rule.wn:0.7)+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">故障车辆 Wf</div><div class="ant-form-control"><input class="ant-input" id="rule-wf" type="number" step="0.1" value="'+(rule?rule.wf:0.3)+'"></div></div></div>';
  html+='</div>';

  var lv=rule?rule.levels:{excellent:90,good:75,pass:60};
  html+='<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2">等级阈值</h4>';
  html+='<div class="grid grid-cols-3 gap-4"><div class="ant-form-item"><div class="ant-form-label">优秀 ≥</div><div class="ant-form-control"><input class="ant-input" id="lv-excellent" type="number" value="'+lv.excellent+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">良好 ≥</div><div class="ant-form-control"><input class="ant-input" id="lv-good" type="number" value="'+lv.good+'"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">合格 ≥</div><div class="ant-form-control"><input class="ant-input" id="lv-pass" type="number" value="'+lv.pass+'"></div></div></div>';
  openModal(isEdit?'编辑评估规则 - '+rule.name:'新建评估规则',html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitRuleForm(\''+(isEdit?'edit':'new')+'\',\''+(rule?rule.id:'')+'\')">'+(isEdit?'保存修改（生成新版本）':'提交创建')+'</button>'});
  toggleRuleModeFields();
  updateRuleTotals();
}
function toggleRuleModeFields(){
  var m=document.getElementById('rule-mode').value;
  document.getElementById('rule-penalty-block').style.display=m==='penalty'?'':'none';
  document.getElementById('rule-weight-block').style.display=m==='weight'?'':'none';
}
function updateRuleTotals(){
  var gt=0;document.querySelectorAll('.rule-group-score').forEach(function(inp){gt+=parseInt(inp.value)||0;});
  var gEl=document.getElementById('rule-group-total');if(gEl)gEl.textContent=gt;
  var wt=0;document.querySelectorAll('.rule-weight').forEach(function(inp){wt+=parseInt(inp.value)||0;});
  var wEl=document.getElementById('rule-weight-total');if(wEl)wEl.textContent=wt;
}
function snapshotRule(r){
  return {version:r.version,time:new Date().toISOString().substring(0,10),scoringMode:r.scoringMode,groupScores:Object.assign({},r.groupScores),bonusCap:r.bonusCap,weightConfig:Object.assign({},r.weightConfig),wn:r.wn,wf:r.wf,levels:Object.assign({},r.levels)};
}
function submitRuleForm(mode,ruleId){
  var name=document.getElementById('rule-name').value.trim();
  if(!name){alert('请填写规则名称');return;}
  var scoringMode=document.getElementById('rule-mode').value;
  var base={
    name:name,scoringMode:scoringMode,
    vehicleType:document.getElementById('rule-vehicle').value,
    periodType:document.getElementById('rule-period').value,
    effectiveStart:document.getElementById('rule-start').value,
    effectiveEnd:document.getElementById('rule-end').value,
    schedule:document.getElementById('rule-schedule').value,
    status:document.getElementById('rule-status').value,
    levels:{excellent:parseInt(document.getElementById('lv-excellent').value)||90,good:parseInt(document.getElementById('lv-good').value)||75,pass:parseInt(document.getElementById('lv-pass').value)||60}
  };
  if(scoringMode==='penalty'){
    var gs={},total=0;
    document.querySelectorAll('.rule-group-score').forEach(function(inp){var v=parseInt(inp.value)||0;gs[inp.getAttribute('data-code')]=v;total+=v;});
    if(total!==100){alert('一级分组分值合计必须等于 100，当前合计：'+total);return;}
    base.groupScores=gs;base.bonusCap=parseInt(document.getElementById('rule-bonus').value)||0;
    base.weightConfig={};base.wn=0.7;base.wf=0.3;
  }else{
    var wc={},wt=0;
    document.querySelectorAll('.rule-weight').forEach(function(inp){var v=parseInt(inp.value)||0;wc[inp.getAttribute('data-code')]=v;wt+=v;});
    if(wt!==100){alert('指标权重合计必须等于 100，当前合计：'+wt);return;}
    var wn=parseFloat(document.getElementById('rule-wn').value)||0;
    var wf=parseFloat(document.getElementById('rule-wf').value)||0;
    if(Math.abs(wn+wf-1)>0.01){alert('正常车辆权重 Wn 与故障车辆权重 Wf 之和必须等于 1');return;}
    base.weightConfig=wc;base.wn=wn;base.wf=wf;base.groupScores={};base.bonusCap=parseInt(document.getElementById('rule-bonus')?document.getElementById('rule-bonus').value:10)||10;
  }
  if(mode==='new'){
    base.id='RUL-'+String(rulesData.length+1).padStart(3,'0');
    base.version='V1.0';base.versions=[];
    rulesData.push(base);
  }else{
    var r=rulesData.find(function(x){return x.id===ruleId});if(!r)return;
    r.versions=r.versions||[];r.versions.push(snapshotRule(r));
    var verNum=parseFloat(r.version.replace('V',''))||1;
    Object.assign(r,base);r.version='V'+(verNum+0.1).toFixed(1);
  }
  closeModal();renderRules();
}
function openRuleDetail(id){
  var r=rulesData.find(function(ru){return ru.id===id});if(!r)return;
  var html='<p class="mb-2"><b>规则：</b>'+r.name+'（'+r.version+'）</p>';
  html+='<p class="mb-2"><b>计分口径：</b>'+modeBadge(r.scoringMode)+'<b class="ml-4">适用对象：</b>'+r.vehicleType+'<b class="ml-4">周期：</b>'+r.periodType+'</p>';
  html+='<p class="mb-2"><b>生效：</b>'+r.effectiveStart+' ~ '+r.effectiveEnd+'<b class="ml-4">定期生成：</b>'+r.schedule+'</p>';
  if(r.scoringMode==='penalty'){
    html+='<h4 class="text-sm font-semibold mt-3 mb-2">一级分组分值（权重）</h4>';
    html+='<table class="ant-table"><thead><tr><th>一级分组</th><th>分值（权重）</th></tr></thead><tbody>';
    Object.keys(r.groupScores).forEach(function(k){html+='<tr><td>'+groupName(k)+'（'+k+'）</td><td>'+r.groupScores[k]+'</td></tr>';});
    html+='<tr><td class="font-semibold">合计</td><td class="font-semibold">'+Object.keys(r.groupScores).reduce(function(s,k){return s+r.groupScores[k];},0)+'</td></tr>';
    html+='</tbody></table><p class="mt-3"><b>加分项上限：</b>'+r.bonusCap+' 分</p>';
  }else{
    html+='<h4 class="text-sm font-semibold mt-3 mb-2">指标权重配置</h4>';
    html+='<table class="ant-table"><thead><tr><th>指标</th><th>权重</th></tr></thead><tbody>';
    Object.keys(r.weightConfig).forEach(function(k){var ind=indicators.find(function(i){return i.code===k});html+='<tr><td>'+(ind?ind.name:k)+'</td><td>'+r.weightConfig[k]+'</td></tr>';});
    html+='<tr><td class="font-semibold">合计</td><td class="font-semibold">'+Object.keys(r.weightConfig).reduce(function(s,k){return s+r.weightConfig[k];},0)+'</td></tr>';
    html+='</tbody></table><p class="mt-3"><b>企业权重：</b>Wn='+r.wn+'，Wf='+r.wf+'</p>';
  }
  html+='<p class="mt-3"><b>等级阈值：</b>优秀 ≥ '+r.levels.excellent+'，良好 ≥ '+r.levels.good+'，合格 ≥ '+r.levels.pass+'</p>';
  openModal('规则配置详情 - '+r.name,html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">关闭</button>'});
}
function openVersionHistory(id){
  var r=rulesData.find(function(ru){return ru.id===id});if(!r)return;var versions=r.versions||[];
  var html='<p class="mb-3"><b>规则：</b>'+r.name+' | <b>当前版本：</b>'+r.version+'</p>';
  html+='<table class="ant-table"><thead><tr><th>版本</th><th>时间</th><th>计分口径</th><th>配置摘要</th><th>操作</th></tr></thead><tbody>';
  if(versions.length===0)html+='<tr><td colspan="5" class="text-center text-[#00000040]">暂无历史版本</td></tr>';
  versions.forEach(function(v){
    var summary=v.scoringMode==='penalty'?('分组合计 '+Object.keys(v.groupScores||{}).reduce(function(s,k){return s+v.groupScores[k];},0)+' | 加分上限 '+v.bonusCap):('权重合计 '+Object.keys(v.weightConfig||{}).reduce(function(s,k){return s+v.weightConfig[k];},0)+' | Wn='+v.wn+' Wf='+v.wf);
    html+='<tr><td>'+v.version+'</td><td>'+v.time+'</td><td>'+modeBadge(v.scoringMode||'penalty')+'</td><td class="text-xs">'+summary+'</td><td><button class="ant-btn-link" onclick="viewVersionSnapshot(\''+id+'\',\''+v.version+'\')">查看快照</button></td></tr>';
  });
  html+='</tbody></table>';
  openModal('版本历史 - '+r.name,html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">关闭</button>'});
}
function viewVersionSnapshot(ruleId,version){
  var r=rulesData.find(function(ru){return ru.id===ruleId});if(!r)return;var snap=(r.versions||[]).find(function(v){return v.version===version});if(!snap)return;
  var html='<p class="mb-2"><b>版本：</b>'+snap.version+' | <b>时间：</b>'+snap.time+' | <b>计分口径：</b>'+modeBadge(snap.scoringMode||'penalty')+'</p>';
  if((snap.scoringMode||'penalty')==='penalty'){
    html+='<table class="ant-table"><thead><tr><th>一级分组</th><th>分值（权重）</th></tr></thead><tbody>';
    Object.keys(snap.groupScores||{}).forEach(function(k){html+='<tr><td>'+groupName(k)+'</td><td>'+snap.groupScores[k]+'</td></tr>';});
    html+='</tbody></table><p class="mt-2">加分项上限：'+snap.bonusCap+' 分</p>';
  }else{
    html+='<table class="ant-table"><thead><tr><th>指标</th><th>权重</th></tr></thead><tbody>';
    Object.keys(snap.weightConfig||{}).forEach(function(k){var ind=indicators.find(function(i){return i.code===k});html+='<tr><td>'+(ind?ind.name:k)+'</td><td>'+snap.weightConfig[k]+'</td></tr>';});
    html+='</tbody></table><p class="mt-2">Wn='+snap.wn+'，Wf='+snap.wf+'</p>';
  }
  html+='<p class="mt-2 text-xs text-[#00000073]">等级阈值：优秀 ≥ '+(snap.levels?snap.levels.excellent:90)+'，良好 ≥ '+(snap.levels?snap.levels.good:75)+'，合格 ≥ '+(snap.levels?snap.levels.pass:60)+'</p>';
  openModal('版本快照 - '+version,html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">关闭</button>'});
}
function copyRule(id){
  var r=rulesData.find(function(ru){return ru.id===id});if(!r)return;
  var copy=JSON.parse(JSON.stringify(r));
  copy.id='RUL-'+String(rulesData.length+1).padStart(3,'0');
  copy.name=r.name+'（副本）';copy.version='V1.0';copy.versions=[];copy.status='生效中';
  rulesData.push(copy);renderRules();
  alert('已复制评估规则，可在列表中编辑后生效');
}

// ========== 车辆评估报告 ==========
var pagerVehicle,pagerEnterprise;
function renderVehicle(){
  var html='<div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">车辆评估报告列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openCreateVehicleReport()">+ 手动创建报告</button></div>';
  html+='<div class="summary-strip"><span>报告口径 <b>扣分制</b></span><span>车辆参与分组 <b>运行合规 / 交通安全 / 数据质量</b></span><span>车辆得分 = 参与分组得分合计 ÷ 参与分组权重合计 × 100</span></div>';
  html+='<div class="filter-bar"><div class="filter-row">';
  html+='<div class="filter-item"><label>车辆VIN/车牌</label><input class="ant-input" placeholder="输入VIN或车牌搜索"></div>';
  html+='<div class="filter-item"><label>所属企业</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>评估等级</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>生成方式</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>评估周期</label><input class="ant-input" type="date" value="2025-10-01"><span>至</span><input class="ant-input" type="date" value="2026-04-30"></div>';
  html+='<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary">查询</button><button class="ant-btn">重置</button></div>';
  html+='</div></div>';
  html+='<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>报告编号</th><th>车辆VIN</th><th>车牌号</th><th>所属企业</th><th>评估规则</th><th>评估周期</th><th>测试时长</th><th>最终得分</th><th>评估等级</th><th>生成方式</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
  var cpV=pagerVehicle?pagerVehicle.getCurrentPage():1;
  var psV=pagerVehicle?pagerVehicle.getPageSize():10;
  vehicleReports.slice((cpV-1)*psV,(cpV-1)*psV+psV).forEach(function(r){
    html+='<tr><td>'+r.reportId+'</td><td class="text-xs">'+r.vin+'</td><td>'+r.plate+'</td><td>'+r.enterprise+'</td><td class="text-xs">'+r.ruleName+'</td><td>'+r.period+'</td><td class="text-right">'+r.testDuration+'</td><td class="font-semibold text-right">'+r.score+'</td><td>'+levelTag(r.level)+'</td><td>'+(r.genType==='定期生成'?'<span class="ant-tag ant-tag-default">定期生成</span>':'<span class="ant-tag ant-tag-processing">手动创建</span>')+'</td><td>'+r.genTime+'</td><td class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="openVehicleReportDetail(\''+r.reportId+'\')">查看</button><button class="ant-btn-link" onclick="alert(\'PDF报告下载中...\')">下载PDF</button></td></tr>';
  });
  html+='</tbody></table></div>';
  html+='<div class="flex items-center justify-end px-4 py-3"><div id="pagerBarVehicle"></div></div></div>';
  document.getElementById('tab-vehicle').innerHTML=html;
  if(window.pagerVehicle)pagerVehicle.destroy();
  pagerVehicle=new Pagination({container:'pagerBarVehicle',pageSize:10,pageSizeOptions:[10,20,50,100],onPageChange:function(){renderVehicle();},onPageSizeChange:function(){renderVehicle();}});
  pagerVehicle.setTotal(vehicleReports.length);
}

function openCreateVehicleReport(){
  var penaltyRules=rulesData.filter(function(r){return r.scoringMode==='penalty'&&r.status==='生效中';});
  var html='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>选择车辆</div><div class="ant-form-control"><select class="ant-input" id="vrep-vehicle">'+vins.map(function(v,idx){return '<option value="'+idx+'">'+v+'（'+plates[idx]+' / '+enterprises[idx]+'）</option>';}).join('')+'</select></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估规则</div><div class="ant-form-control"><select class="ant-input" id="vrep-rule">'+penaltyRules.map(function(r){return '<option value="'+r.id+'">'+r.name+'（'+r.version+'）</option>';}).join('')+'</select></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估开始时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="vrep-start" value="2026-04-01"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估结束时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="vrep-end" value="2026-04-30"></div></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">备注说明</div><div class="ant-form-control"><textarea class="ant-input" id="vrep-note" style="height:60px;padding:8px 12px" placeholder="可填写手动创建原因或特殊说明"></textarea></div></div>';
  openModal('手动创建车辆评估报告',html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitVehicleReport()">生成报告</button>'});
}

function submitVehicleReport(){
  var vi=parseInt(document.getElementById('vrep-vehicle').value)||0;
  var ruleId=document.getElementById('vrep-rule').value;
  var rule=rulesData.find(function(r){return r.id===ruleId;});
  if(!rule){alert('请选择评估规则');return;}
  var rep=buildVehicleReport(vi,6,rule);
  rep.reportId='VR-'+String(vehicleReports.length+1).padStart(4,'0');
  rep.genType='手动创建';
  rep.period='自定义周期';
  rep.periodStart=document.getElementById('vrep-start').value;
  rep.periodEnd=document.getElementById('vrep-end').value;
  rep.genTime=new Date().toISOString().replace('T',' ').substring(0,19);
  vehicleReports.unshift(rep);
  closeModal();renderVehicle();
  alert('车辆评估报告已生成');
}

function openVehicleReportDetail(reportId){
  var r=vehicleReports.find(function(x){return x.reportId===reportId})||vehicleReports[0];
  var scoreColor=r.score>=90?'#52c41a':r.score>=75?'#1677ff':r.score>=60?'#fa8c16':'#f5222d';
  var html='<div class="score-card"><div class="score-value" style="color:'+scoreColor+'">'+r.score+'</div><div class="score-level">'+levelTag(r.level)+'</div></div>';
  html+='<div class="ant-descriptions"><div class="ant-descriptions-row"><div class="ant-descriptions-label">报告编号</div><div class="ant-descriptions-value">'+r.reportId+'</div><div class="ant-descriptions-label">生成方式</div><div class="ant-descriptions-value">'+(r.genType==='定期生成'?'<span class="ant-tag ant-tag-default">定期生成</span>':'<span class="ant-tag ant-tag-processing">手动创建</span>')+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">车辆VIN</div><div class="ant-descriptions-value">'+r.vin+'</div><div class="ant-descriptions-label">车牌号</div><div class="ant-descriptions-value">'+r.plate+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">所属企业</div><div class="ant-descriptions-value">'+r.enterprise+'</div><div class="ant-descriptions-label">评估规则</div><div class="ant-descriptions-value">'+r.ruleName+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">评估周期</div><div class="ant-descriptions-value">'+r.period+' ('+r.periodStart+' ~ '+r.periodEnd+')</div><div class="ant-descriptions-label">测试时长</div><div class="ant-descriptions-value">'+r.testDuration+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">生成时间</div><div class="ant-descriptions-value">'+r.genTime+'</div><div class="ant-descriptions-label">计分口径</div><div class="ant-descriptions-value">'+modeBadge('penalty')+'</div></div></div>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';
  html+='<table class="ant-table mb-2"><thead><tr><th>一级分组</th><th>分组分值（权重）</th><th>组内扣分</th><th>组得分</th></tr></thead><tbody>';
  (r.groups||[]).forEach(function(g){html+='<tr><td>'+g.name+'（'+g.code+'）</td><td class="text-right">'+g.score+'</td><td class="text-right" style="color:#ff4d4f">'+(g.deduct?'-'+g.deduct:'0')+'</td><td class="text-right font-semibold">'+g.earned+'</td></tr>';});
  html+='</tbody></table><p class="text-xs text-[#00000073] mb-4">参与分组权重合计 '+r.totalGroupScore+' 分，车辆得分按该合计归一化至百分制；企业级分组（应急与协同、加分项）不计入车辆得分。</p>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">扣分明细</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>指标</th><th>扣分情形</th><th>次数</th><th>单次扣分</th><th>累计扣分</th><th>证据引用</th></tr></thead><tbody>';
  if(!r.items||!r.items.length){html+='<tr><td colspan="6" class="text-center text-[#00000040]">本周期无扣分记录</td></tr>';}
  (r.items||[]).forEach(function(it){html+='<tr><td>'+it.name+'</td><td class="text-xs">'+it.caseName+'</td><td class="text-right">'+it.count+it.unit+'</td><td class="text-right">'+it.unitPoints+'</td><td class="text-right" style="color:#ff4d4f">-'+it.deduct+'</td><td class="text-xs text-[#00000073]">'+it.evidence+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">等级判定标准</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>分数区间</th><th>等级</th><th>判定说明</th></tr></thead><tbody>';
  levelCriteria.forEach(function(lc){html+='<tr'+(r.level===lc.level?' style="background:#f6ffed"':'')+'><td class="font-semibold">'+lc.range+'</td><td><span class="ant-tag '+lc.tag+'">'+lc.level+'</span></td><td class="text-xs text-[#00000073]">'+lc.desc+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">评估规则说明</h4>';
  html+='<div class="p-3 bg-[#fafafa] rounded text-xs text-[#00000073] mb-4">规则：'+r.ruleName+'（版本 '+r.ruleSnapshot.version+'）｜计分口径：扣分制｜分组权重：'+Object.keys(r.ruleSnapshot.groupScores).map(function(k){return groupName(k)+' '+r.ruleSnapshot.groupScores[k]+'分';}).join('、')+'｜等级阈值：优秀≥'+r.ruleSnapshot.levels.excellent+'、良好≥'+r.ruleSnapshot.levels.good+'、合格≥'+r.ruleSnapshot.levels.pass+'</div>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2">历史得分趋势</h4>';
  html+='<div id="vTrendChart" style="height:200px;"></div>';
  openModal('车辆评估报告 - '+r.reportId,html,{wide:true,maxHeight:'88vh',footer:'<button class="ant-btn" onclick="closeModal()">关闭</button><button class="ant-btn ant-btn-primary" onclick="alert(\'PDF报告下载中...\')">下载PDF报告</button>'});
  setTimeout(function(){
    var c=initChart('vTrendChart');
    if(c){var historyScores=vehicleReports.filter(function(x){return x.vin===r.vin}).map(function(x){return parseFloat(x.score)}).slice(-5);c.setOption({tooltip:{},xAxis:{data:['前4期','前3期','前2期','前1期','当期']},yAxis:{name:'得分',min:0,max:100},series:[{type:'line',data:historyScores,lineStyle:{color:'#1677ff',width:2},smooth:true,markLine:{silent:true,data:[{yAxis:60,lineStyle:{color:'#f5222d',type:'dashed'},label:{formatter:'合格线'}}]}}],grid:{left:45,right:20,top:10,bottom:30}});}
  },200);
}

// ========== 企业评估报告 ==========
function enterpriseVehicleStats(r){
  var n=0,f=0,o=0;
  (r.vehicles||[]).forEach(function(v){if(v.status==='正常')n++;else if(v.status==='故障')f++;else o++;});
  return {normal:n,fault:f,offline:o};
}
function renderEnterprise(){
  var html='<div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">企业评估报告列表</h4><button class="ant-btn ant-btn-primary ant-btn-sm" onclick="openCreateEnterpriseReport()">+ 手动创建报告</button></div>';
  html+='<div class="summary-strip"><span>报告口径 <b>扣分制</b></span><span>企业得分 = Σ一级分组得分 + 加分</span><span>得分范围 <b>1 ~ 100</b></span><span>车辆级扣分按企业全部车辆汇总</span></div>';
  html+='<div class="filter-bar"><div class="filter-row">';
  html+='<div class="filter-item"><label>企业名称</label><input class="ant-input" placeholder="输入企业名称搜索"></div>';
  html+='<div class="filter-item"><label>评估等级</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>生成方式</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>评估周期</label><input class="ant-input" type="date" value="2025-10-01"><span>至</span><input class="ant-input" type="date" value="2026-04-30"></div>';
  html+='<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary">查询</button><button class="ant-btn">重置</button></div>';
  html+='</div></div>';
  html+='<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th>排名</th><th>报告编号</th><th>企业名称</th><th>评估规则</th><th>评估周期</th><th>正常车辆</th><th>故障车辆</th><th>离线车辆</th><th>综合得分</th><th>评估等级</th><th>生成方式</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
  var cpE=pagerEnterprise?pagerEnterprise.getCurrentPage():1;
  var psE=pagerEnterprise?pagerEnterprise.getPageSize():10;
  enterpriseReports.slice((cpE-1)*psE,(cpE-1)*psE+psE).forEach(function(r){
    var st=enterpriseVehicleStats(r);
    var rankCls=r.rank===1?'top1':(r.rank===2?'top2':(r.rank===3?'top3':''));
    html+='<tr><td class="text-center"><span class="rank-badge '+rankCls+'">'+(r.rank||'-')+'</span></td><td>'+r.reportId+'</td><td class="font-medium">'+r.name+'</td><td class="text-xs">'+r.ruleName+'</td><td>'+r.period+'</td><td class="text-right">'+st.normal+'</td><td class="text-right">'+st.fault+'</td><td class="text-right">'+st.offline+'</td><td class="font-semibold text-right">'+r.score+'</td><td>'+levelTag(r.level)+'</td><td>'+(r.genType==='定期生成'?'<span class="ant-tag ant-tag-default">定期生成</span>':'<span class="ant-tag ant-tag-processing">手动创建</span>')+'</td><td>'+r.genTime+'</td><td class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="openEnterpriseReportDetail(\''+r.reportId+'\')">查看</button><button class="ant-btn-link" onclick="alert(\'PDF报告下载中...\')">下载PDF</button></td></tr>';
  });
  html+='</tbody></table></div>';
  html+='<div class="flex items-center justify-end px-4 py-3"><div id="pagerBarEnterprise"></div></div></div>';
  document.getElementById('tab-enterprise').innerHTML=html;
  if(window.pagerEnterprise)pagerEnterprise.destroy();
  pagerEnterprise=new Pagination({container:'pagerBarEnterprise',pageSize:10,pageSizeOptions:[10,20,50,100],onPageChange:function(){renderEnterprise();},onPageSizeChange:function(){renderEnterprise();}});
  pagerEnterprise.setTotal(enterpriseReports.length);
}

function openCreateEnterpriseReport(){
  var penaltyRules=rulesData.filter(function(r){return r.scoringMode==='penalty'&&r.status==='生效中';});
  var html='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>选择企业</div><div class="ant-form-control"><select class="ant-input" id="erep-enterprise">'+enterprises.slice(0,8).map(function(e,idx){return '<option value="'+idx+'">'+e+'</option>';}).join('')+'</select></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估规则</div><div class="ant-form-control"><select class="ant-input" id="erep-rule">'+penaltyRules.map(function(r){return '<option value="'+r.id+'">'+r.name+'（'+r.version+'）</option>';}).join('')+'</select></div></div>';
  html+='<div class="grid grid-cols-2 gap-4"><div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估开始时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="erep-start" value="2026-04-01"></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label"><span class="required">*</span>评估结束时间</div><div class="ant-form-control"><input class="ant-input" type="date" id="erep-end" value="2026-04-30"></div></div></div>';
  html+='<div class="ant-form-item"><div class="ant-form-label">备注说明</div><div class="ant-form-control"><textarea class="ant-input" id="erep-note" style="height:60px;padding:8px 12px" placeholder="可填写手动创建原因或特殊说明"></textarea></div></div>';
  openModal('手动创建企业评估报告',html,{wide:true,footer:'<button class="ant-btn" onclick="closeModal()">取消</button><button class="ant-btn ant-btn-primary" onclick="submitEnterpriseReport()">生成报告</button>'});
}

function submitEnterpriseReport(){
  var ei=parseInt(document.getElementById('erep-enterprise').value)||0;
  var ruleId=document.getElementById('erep-rule').value;
  var rule=rulesData.find(function(r){return r.id===ruleId;});
  if(!rule){alert('请选择评估规则');return;}
  var rep=buildEnterpriseReport(ei,2,rule);
  rep.reportId='ER-'+String(enterpriseReports.length+1).padStart(4,'0');
  rep.genType='手动创建';
  rep.period='自定义周期';
  rep.periodStart=document.getElementById('erep-start').value;
  rep.periodEnd=document.getElementById('erep-end').value;
  rep.genTime=new Date().toISOString().replace('T',' ').substring(0,19);
  enterpriseReports.unshift(rep);
  enterpriseReports.forEach(function(r){r.rank=0;});
  var samePeriod=enterpriseReports.filter(function(r){return r.period===rep.period;});
  samePeriod.sort(function(a,b){return b.score-a.score;});
  samePeriod.forEach(function(r,i){r.rank=i+1;});
  closeModal();renderEnterprise();
  alert('企业评估报告已生成');
}

function openEnterpriseReportDetail(reportId){
  var r=enterpriseReports.find(function(x){return x.reportId===reportId})||enterpriseReports[0];
  var st=enterpriseVehicleStats(r);
  var scoreColor=r.score>=90?'#52c41a':r.score>=75?'#1677ff':r.score>=60?'#fa8c16':'#f5222d';
  var html='<div class="score-card"><div class="score-value" style="color:'+scoreColor+'">'+r.score+'</div><div class="score-level">'+levelTag(r.level)+'<span class="ml-2 text-xs text-[#00000073]">当前周期排名第 '+r.rank+' 名</span></div></div>';
  html+='<div class="ant-descriptions"><div class="ant-descriptions-row"><div class="ant-descriptions-label">报告编号</div><div class="ant-descriptions-value">'+r.reportId+'</div><div class="ant-descriptions-label">生成方式</div><div class="ant-descriptions-value">'+(r.genType==='定期生成'?'<span class="ant-tag ant-tag-default">定期生成</span>':'<span class="ant-tag ant-tag-processing">手动创建</span>')+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">企业名称</div><div class="ant-descriptions-value">'+r.name+'</div><div class="ant-descriptions-label">评估规则</div><div class="ant-descriptions-value">'+r.ruleName+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">评估周期</div><div class="ant-descriptions-value">'+r.period+' ('+r.periodStart+' ~ '+r.periodEnd+')</div><div class="ant-descriptions-label">生成时间</div><div class="ant-descriptions-value">'+r.genTime+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">正常车辆数</div><div class="ant-descriptions-value">'+st.normal+'</div><div class="ant-descriptions-label">故障车辆数</div><div class="ant-descriptions-value">'+st.fault+'</div></div>';
  html+='<div class="ant-descriptions-row"><div class="ant-descriptions-label">离线车辆数</div><div class="ant-descriptions-value">'+st.offline+'</div><div class="ant-descriptions-label">正常车辆平均得分</div><div class="ant-descriptions-value">'+r.avgNormal+'</div></div></div>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mt-4 mb-2 pb-2 border-b border-[#f0f0f0]">一级分组得分</h4>';
  html+='<table class="ant-table mb-2"><thead><tr><th>一级分组</th><th>分组分值（权重）</th><th>组内扣分</th><th>组得分</th></tr></thead><tbody>';
  (r.groups||[]).forEach(function(g){html+='<tr><td>'+g.name+'（'+g.code+'）</td><td class="text-right">'+g.score+'</td><td class="text-right" style="color:#ff4d4f">'+(g.deduct?'-'+g.deduct:'0')+'</td><td class="text-right font-semibold">'+g.earned+'</td></tr>';});
  html+='<tr><td class="font-semibold">加分项</td><td class="text-right">上限 '+(r.ruleSnapshot.bonusCap||10)+'</td><td class="text-right" style="color:#52c41a">+'+(r.bonus||0)+'</td><td class="text-right font-semibold">'+(r.bonus||0)+'</td></tr>';
  html+='</tbody></table><p class="text-xs text-[#00000073] mb-4">企业得分 = 各分组得分合计 + 加分项，封顶 100 分，下限 1 分；车辆级扣分由该企业全部车辆扣分汇总形成。</p>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">企业扣分明细</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>指标</th><th>扣分情形</th><th>次数</th><th>单次扣分</th><th>累计扣分</th><th>证据引用</th></tr></thead><tbody>';
  if(!r.items||!r.items.length){html+='<tr><td colspan="6" class="text-center text-[#00000040]">本周期无扣分记录</td></tr>';}
  (r.items||[]).forEach(function(it){html+='<tr><td>'+it.name+'</td><td class="text-xs">'+it.caseName+'</td><td class="text-right">'+it.count+it.unit+'</td><td class="text-right">'+it.unitPoints+'</td><td class="text-right" style="color:#ff4d4f">-'+it.deduct+'</td><td class="text-xs text-[#00000073]">'+it.evidence+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">加分记录</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>加分项</th><th>依据</th><th>加分</th></tr></thead><tbody>';
  if(!r.bonusItems||!r.bonusItems.length){html+='<tr><td colspan="3" class="text-center text-[#00000040]">本周期无加分记录</td></tr>';}
  (r.bonusItems||[]).forEach(function(b){html+='<tr><td>'+b.name+'</td><td class="text-xs text-[#00000073]">'+b.evidence+'</td><td class="text-right" style="color:#52c41a">+'+b.points+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">企业测试车辆信息</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>车辆编号（VIN）</th><th>车牌号</th><th>测试时长</th><th>车辆评估得分</th><th>状态</th></tr></thead><tbody>';
  (r.vehicles||[]).forEach(function(v){html+='<tr><td class="text-xs">'+v.vin+'</td><td>'+v.plate+'</td><td class="text-right">'+v.testDuration+'</td><td class="text-right font-semibold">'+v.score+'</td><td>'+(v.status==='正常'?'<span class="ant-tag ant-tag-success">正常</span>':(v.status==='故障'?'<span class="ant-tag ant-tag-warning">故障</span>':'<span class="ant-tag ant-tag-error">离线</span>'))+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">等级判定标准</h4>';
  html+='<table class="ant-table mb-4"><thead><tr><th>分数区间</th><th>等级</th><th>判定说明</th></tr></thead><tbody>';
  levelCriteria.forEach(function(lc){html+='<tr'+(r.level===lc.level?' style="background:#f6ffed"':'')+'><td class="font-semibold">'+lc.range+'</td><td><span class="ant-tag '+lc.tag+'">'+lc.level+'</span></td><td class="text-xs text-[#00000073]">'+lc.desc+'</td></tr>';});
  html+='</tbody></table>';

  html+='<h4 class="text-sm font-semibold text-[#000000d9] mb-2 pb-2 border-b border-[#f0f0f0]">评估规则说明</h4>';
  html+='<div class="p-3 bg-[#fafafa] rounded text-xs text-[#00000073] mb-4">规则：'+r.ruleName+'（版本 '+r.ruleSnapshot.version+'）｜计分口径：扣分制｜分组权重：'+Object.keys(r.ruleSnapshot.groupScores).map(function(k){return groupName(k)+' '+r.ruleSnapshot.groupScores[k]+'分';}).join('、')+'｜加分上限：'+r.ruleSnapshot.bonusCap+' 分｜等级阈值：优秀≥'+r.ruleSnapshot.levels.excellent+'、良好≥'+r.ruleSnapshot.levels.good+'、合格≥'+r.ruleSnapshot.levels.pass+'</div>';

  html+='<div class="grid grid-cols-2 gap-4"><div class="card"><h4 class="text-sm font-semibold mb-2">车辆构成分析</h4><div id="ePieChart" style="height:240px;"></div></div><div class="card"><h4 class="text-sm font-semibold mb-2">历史得分趋势</h4><div id="eTrendChart" style="height:240px;"></div></div></div>';

  openModal('企业评估报告 - '+r.reportId,html,{wide:true,maxHeight:'88vh',footer:'<button class="ant-btn" onclick="closeModal()">关闭</button><button class="ant-btn ant-btn-primary" onclick="alert(\'PDF报告下载中...\')">下载PDF报告</button>'});
  setTimeout(function(){
    var pc=initChart('ePieChart');
    if(pc)pc.setOption({tooltip:{},series:[{type:'pie',radius:['45%','68%'],center:['50%','48%'],data:[{value:st.normal,name:'正常',itemStyle:{color:'#52c41a'}},{value:st.fault,name:'故障',itemStyle:{color:'#fa8c16'}},{value:st.offline,name:'离线',itemStyle:{color:'#f5222d'}}],label:{formatter:'{b}\n{d}%',fontSize:10}}]});
    var tc=initChart('eTrendChart');
    if(tc){var historyScores=enterpriseReports.filter(function(x){return x.name===r.name}).map(function(x){return x.score}).slice(-5);tc.setOption({tooltip:{},xAxis:{data:['前4期','前3期','前2期','前1期','当期']},yAxis:{name:'得分',min:0,max:100},series:[{type:'line',data:historyScores,lineStyle:{color:'#1677ff',width:2},smooth:true,markLine:{silent:true,data:[{yAxis:60,lineStyle:{color:'#f5222d',type:'dashed'},label:{formatter:'合格线'}}]}}],grid:{left:45,right:20,top:10,bottom:30}});}
  },200);
}

// ========== 评估报告管理 ==========
var pagerReport;
function getAllReports(){
  var list=[];
  vehicleReports.forEach(function(r){list.push({reportId:r.reportId,type:'车辆评估报告',target:r.vin+' / '+r.plate,owner:r.enterprise,rule:r.ruleName,period:r.period,score:r.score,level:r.level,genType:r.genType,genTime:r.genTime});});
  enterpriseReports.forEach(function(r){list.push({reportId:r.reportId,type:'企业评估报告',target:r.name,owner:r.name,rule:r.ruleName,period:r.period,score:r.score,level:r.level,genType:r.genType,genTime:r.genTime});});
  list.sort(function(a,b){return a.genTime<b.genTime?1:(a.genTime>b.genTime?-1:0);});
  return list;
}
function renderReports(){
  var all=getAllReports();
  var html='<div class="flex justify-between items-center mb-4"><h4 class="text-sm font-semibold text-[#000000d9]">车辆与企业评估报告统一管理</h4>';
  html+='<div class="flex gap-2"><button class="ant-btn ant-btn-sm" onclick="exportReports(\'Excel\')">批量导出 Excel</button><button class="ant-btn ant-btn-sm" onclick="exportReports(\'CSV\')">批量导出 CSV</button></div></div>';
  html+='<div class="summary-strip"><span>报告总数 <b>'+all.length+'</b></span><span>车辆报告 <b>'+vehicleReports.length+'</b></span><span>企业报告 <b>'+enterpriseReports.length+'</b></span><span>支持按车辆编号、企业名称、报告时间筛选</span></div>';
  html+='<div class="filter-bar"><div class="filter-row">';
  html+='<div class="filter-item"><label>报告类型</label><div class="ant-select">全部<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></div></div>';
  html+='<div class="filter-item"><label>车辆编号/企业名称</label><input class="ant-input" placeholder="输入VIN、车牌或企业名称搜索"></div>';
  html+='<div class="filter-item"><label>报告时间</label><input class="ant-input" type="date" value="2025-10-01"><span>至</span><input class="ant-input" type="date" value="2026-04-30"></div>';
  html+='<div class="flex gap-2 items-end"><button class="ant-btn ant-btn-primary">查询</button><button class="ant-btn">重置</button></div>';
  html+='</div></div>';
  html+='<div class="ant-table-wrapper"><div style="overflow-x:auto"><table class="ant-table"><thead><tr><th style="width:44px"><input type="checkbox" onclick="toggleAllReports(this)"></th><th>报告编号</th><th>报告类型</th><th>对象</th><th>所属企业</th><th>评估规则</th><th>评估周期</th><th>最终得分</th><th>评估等级</th><th>生成方式</th><th>生成时间</th><th>操作</th></tr></thead><tbody>';
  var cpR=pagerReport?pagerReport.getCurrentPage():1;
  var psR=pagerReport?pagerReport.getPageSize():10;
  all.slice((cpR-1)*psR,(cpR-1)*psR+psR).forEach(function(r){
    var viewFn=r.type==='车辆评估报告'?'openVehicleReportDetail(\''+r.reportId+'\')':'openEnterpriseReportDetail(\''+r.reportId+'\')';
    html+='<tr><td class="text-center"><input type="checkbox" class="report-check" value="'+r.reportId+'"></td><td>'+r.reportId+'</td><td>'+(r.type==='车辆评估报告'?'<span class="ant-tag ant-tag-processing">车辆</span>':'<span class="ant-tag ant-tag-success">企业</span>')+'</td><td class="text-xs">'+r.target+'</td><td>'+r.owner+'</td><td class="text-xs">'+r.rule+'</td><td>'+r.period+'</td><td class="font-semibold text-right">'+r.score+'</td><td>'+levelTag(r.level)+'</td><td>'+(r.genType==='定期生成'?'<span class="ant-tag ant-tag-default">定期生成</span>':'<span class="ant-tag ant-tag-processing">手动创建</span>')+'</td><td>'+r.genTime+'</td><td class="flex gap-1 justify-center"><button class="ant-btn-link" onclick="'+viewFn+'">查看</button><button class="ant-btn-link" onclick="alert(\'PDF报告下载中...\')">下载PDF</button></td></tr>';
  });
  html+='</tbody></table></div>';
  html+='<div class="flex items-center justify-end px-4 py-3"><div id="pagerBarReport"></div></div></div>';
  document.getElementById('tab-reports').innerHTML=html;
  if(window.pagerReport)pagerReport.destroy();
  pagerReport=new Pagination({container:'pagerBarReport',pageSize:10,pageSizeOptions:[10,20,50,100],onPageChange:function(){renderReports();},onPageSizeChange:function(){renderReports();}});
  pagerReport.setTotal(all.length);
}
function toggleAllReports(el){document.querySelectorAll('.report-check').forEach(function(c){c.checked=el.checked;});}
function exportReports(fmt){
  var checked=document.querySelectorAll('.report-check:checked');
  if(!checked.length){alert('请勾选需要导出的报告记录，或使用查询条件下导出全部');return;}
  alert('已按 '+fmt+' 格式导出 '+checked.length+' 条报告记录');
}

renderParams();
renderRules();
renderVehicle();
renderEnterprise();
renderReports();
