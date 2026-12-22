// 回歸測試：node --test test/assessment.test.js（不需安裝相依套件）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const F = require('./load')('util.js', 'cpue.js', 'lfq.js', 'cmsy.js', 'spm.js', '../charts.js', '../report.js');
const { util: U, lfq: L, spm: S } = F;
const table = name => U.parseCSV(fs.readFileSync(path.join(__dirname, '../data/example_' + name + '.csv'), 'utf8'));
const near = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b);
const years = Array.from({ length: 12 }, (_, i) => 2000 + i);
const C = years.map((_, i) => 1 + i / 20);
const opt = { years, catch: C, indices: { a: years.map((_, i) => 2 - i / 14) }, se: { a: years.map(() => 0.2) },
  model: 'Schaefer', rDist: 'range', rPrior: [0.2,0.8], psiPrior: [0.9,0.25] };
const change = (a, i, v) => a.map((x, j) => i === j ? v : x);

test('缺漏、重複及格式錯誤不得靜默改寫', () => {
  assert.throws(() => U.parseCSV('a,a\n1,2'), /重複/);
  assert.throws(() => U.parseCSV('a,b\n1,2,3'), /欄數/);
  assert.throws(() => U.parseCSV('a,b\n1,"2'), /雙引號/);
  assert.deepEqual(U.parseCSV('a,b\r\n1,"東,北"\n2,NA').cols.b, ['東,北', null]);
  const shuffled = U.annualData(U.parseCSV('y,c,i\n2011,0,7\n2010,1,6'), 'y', 'c', 2);
  assert.deepEqual(shuffled.pick('i'), [6,7]);
  assert.deepEqual(shuffled.catch, [1,0]);
  assert.throws(() => S.prepare({ ...opt, catch: change(C, 6, null) }), /2006/);
  assert.throws(() => S.prepare({ ...opt, years: change(years, 2, 2001) }), /重複/);
  assert.throws(() => S.prepare({ ...opt, years: change(years, 11, 2012) }), /缺少 2011/);
  assert.throws(() => F.cmsyRun({ year: years, catch: change(C, 6, null) }), /2006/);
  assert.throws(() => F.cmsyRun({ year: years, catch: change(C, 5, -1) }), /2005/);
  assert.throws(() => S.prepare({ ...opt, indices:{a: change(C, 5, 0)} }), /2005/);
  assert.throws(() => S.prepare({ ...opt, se:{a: change(C, 4, null)} }), /2004/);
  assert.throws(() => S.prepare({ ...opt, rPrior:[0.8,0.2] }), /範圍/);
  assert.throws(() => S.prepare({ ...opt, kPrior:[100,0] }), /正數/);
  assert.throws(() => S.effectiveMC({ni:2000,nb:1999,nt:1,nc:1}), /保留/);
  const sparse = S.prepare({ ...opt, indices:{a: change(C, 3, null)}, se:{a: change(C, 3, null)} });
  assert.ok(Number.isNaN(sparse.I[0][3]));
  near(sparse.SE2[0][2], C[2] ** 2 + 1e-6);
});

const rows = [['年','漁獲','努力','海溫','水溫']];
for (let i = 0; i < 60; i++) rows.push([1990 + i % 3, i % 5 ? 8 + (i % 7) : 0, 1 + i % 4, 20 + i % 11, 20 + i % 11]);
const co = { year:'年', catchCol:'漁獲', effortCol:'努力', method:'delta', nsim:250, covars:['海溫'], environment:'海溫' };
const cp = F.cpueStandardize(U.rowsToTable(rows.concat([[1990,null,2,25,25],[1991,1,0,21,21],[1992,3,1,null,22]])), co);
test('CPUE 保留真零、剔除缺報與零努力量，漁海況模型使用完全相同樣本', () => {
  assert.equal(cp.n, 60); assert.equal(cp.rawN,63);
  near(cp.zero_rate,0.2);
  const base = F.cpueStandardize(U.rowsToTable(rows), { ...co, environment:null, covars:[] });
  assert.equal(cp.comparison.length,3);
  cp.comparison.forEach((r,i) => near(r.未納入, base.index[i].std_rel));
  near(U.mean(cp.index.map(i => i.std_rel)),1);
  assert.ok(cp.index.every(i => i.log_se > 0 && i.lci_rel < i.std_rel && i.uci_rel > i.std_rel));
  assert.throws(() => F.cpueStandardize(U.rowsToTable(rows), { ...co, covars:['海溫','水溫'] }), /共線/);
  assert.throws(() => F.cpueStandardize(U.rowsToTable(rows), { ...co, covars:['漁獲'], environment:null }), /重複/);
  assert.throws(() => F.cpueStandardize(U.rowsToTable(rows.map((r,i) => !i ? r : change(r,1,0))), co), /無正值/);
});

const lfq = L.build(table('lfq'), 'date','length_cm','freq',2);
const cc = L.catchCurve(lfq,120,0.2,0.9);
test('體長與漁獲曲線檢核，保留既有 TropFishR 比對基準', () => {
  assert.equal(L.parseDate('2023-02-29'),null);
  assert.equal(L.fmtDate(L.parseDate('2024-02-29')),'2024-02-29');
  assert.equal(lfq.raw_n,27871);
  near(L.score(L.restructure(lfq,7), {Linf:120,K:0.2,t_anchor:0.3}),0.189811,1e-6);
  near(cc.Z,0.45518,1e-5); near(cc.halfWidth, U.qt975(cc.df)*cc.se);
  near(U.qt975(1),12.7062047,1e-6);
  assert.equal(cc.E,null); assert.equal(cc.F,null); assert.match(cc.warnings.join(''),/小於/);
  assert.throws(() => L.catchCurve(lfq,120,0.2,0.2,[-1,3]), /起訖/);
  const rise = { midLengths:[1,2,3,4,5], catch:[[1],[8],[25],[120],[200]] };
  assert.throws(() => L.catchCurve(rise,30,0.2,0.3,[0,3]), /下降/);
});

const cd = table('catch_cpue'), rr = F.cmsyRRange('中'), bk = F.cmsyBkDefault(cd.cols.year, cd.cols.catch, rr);
const cm = F.cmsyRun({ year:cd.cols.year, catch:cd.cols.catch, r_range:rr, bk_start:bk.start, bk_end:bk.end, n:30000 });
test('CMSY 範例在固定種子下重現，Kobe 四區含等號時歸達標一側', () => {
  assert.equal(cm.n_viable,830); assert.equal(cm.sel_r.length,415);
  near(cm.est[2].中位數,14280);
  const p = U.kobeProb([1,0.5,0.5,1.2],[1,0.4,2,1.3]);
  for (const k of ['red','green','orange','yellow']) near(p[k],0.25);
  const first = U.kobeProb(cm.BB_last, cm.FF_last);
  near(first.green + first.orange + first.red + first.yellow,1);
});

test('回溯截點之後的資料不影響配適與預設 K，MASE 只採成對相鄰年份', () => {
  const past = S.peelInput(opt,2);
  assert.equal(past.years.at(-1),2009);
  assert.equal(past.se.a.length,10);
  assert.deepEqual(past,S.peelInput({ ...opt, catch:change(C,11,100000), indices:{a:change(opt.indices.a,10,999)} },2));
  assert.throws(() => S.peelInput(opt,8), /回溯/);
  const hc = [{ yr:[1,2,3,4], _D:{ names:['a'], I:[[1,NaN,2,4]] } },
    { peel:1, ihat:[[1,1,2,4]] }, { peel:2, ihat:[[1,1,6]] }];
  assert.deepEqual(S.mase(hc)[1],{Index:'joint', MASE:0, n:1});
  hc[0]._D.I[0][3] = 2;
  assert.equal(S.mase(hc)[1].MASE,null);
});

test('漁獲情境保留小數及時點，數值下限按路徑累計', () => {
  const fixed = { _D:{ N:3, C:[0.1,0.2,0.3], years:[2022,2023,2024] }, m:2,
    _draws:[{ K:10, r:0.4, P:[0.6,0.6,0.6], s2:0 }] };
  const p = S.projection(fixed,[-1,0,0.025,100],3);
  near(p.levels[1],0.2); near(p.levels[2],0.205); assert.match(p.P_green[2].漁獲量情境,/2.5%/);
  p.median.forEach(a => near(a.bb[0],1.332));
  assert.ok(p.median[0].bb[1] > p.median[1].bb[1]);
  assert.equal(p.P_floor[3]['2025年'],0); assert.equal(p.P_floor[3]['2026年'],1);
  assert.throws(() => S.projection(fixed,[-1.1],3),/100%/);
  for (const model of ['Schaefer','Fox','Pella']) {
    const m = S.shapeFor(model), b = m ** (-1 / (m - 1));
    near(b, { Schaefer:0.5, Fox:1/Math.E, Pella:0.4 }[model], 0.0003);
  }
});

test('單鏈評估、不可解讀的死亡率與模擬報告不得產出確定管理建議', async () => {
  const fit = S.run(opt, {ni:800,nb:300,nt:2,nc:1});
  const diag = S.diagnostics(fit,null,'long');
  assert.equal(diag.find(r => r.診斷項目.includes('R̂')).判定, '未通過');
  const prj = S.projection(fit,[-0.4,0,0.2],4);
  const res = L.elefan(lfq,{ MA:7, Linf_range:[100,160], K_range:[0.1,1], popSize:30,maxiter:25 });
  const mort = { Mt:L.mEmpirical(120,0.2,25,15,false), M:0.9, cc, ind:L.indicators(lfq,120,0.2,0.9,90) };
  // 測試報告本文及圖形規格，不需要瀏覽器渲染器。
  globalThis.Plotly = { toImage: async spec => { assert.ok(spec.data.length); return 'data:image/png;base64,stub'; } };
  const html = await F.report.build({ species:'模擬魚', year:2026, unit:'公噸' },
    { cp:{res:cp,nsim:250}, lf:{lfq,res,mort}, cm:{res:cm}, spm:{fit,diag,prj,set:{quick:true,peels:0}} },
    { year:years, catch:C },true);
  for (const word of ['模擬資料','僅供探索','漁海況敏感度','暫不列','累積觸及下限','H/Hmsy']) assert.ok(html.includes(word),word);
  assert.doesNotMatch(html,/NaN|undefined|Infinity|\{\{[TF]\d+\}\}|建議維持現行漁獲|60% 以上/);
});

test('網頁元素 ID 唯一，CMSY 欄位和圖表分離', () => {
  const h = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const ids = Array.from(h.matchAll(/\sid="([^"]+)"/g), m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(ids.includes('cm_catchplot') && !ids.includes('cm_catch'));
  for (const [,id] of h.matchAll(/data-tab="([^"]+)"/g)) assert.ok(ids.includes(id),id);
});
