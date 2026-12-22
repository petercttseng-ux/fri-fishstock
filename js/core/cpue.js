/* =============================================================================
 * FRI-FishStock 網頁版：CPUE 標準化（對數常態 GLM／Delta-對數常態 GLM）
 * 由 R 版 calc_cpue.R 移植。授權：GPL-3
 * ===========================================================================*/
(function (root) {
  'use strict';
  const FS = root.FS = root.FS || {};
  const U = FS.util;

  /** 建立設計矩陣（處理對比：第一水準為基準，同 R 預設） */
  function design(d, spec, levels) {
    const { year, factors, covars, interact } = spec;
    const n = d[year].length;
    const lv = levels || Object.create(null);
    const facs = [year].concat(factors);
    if (!levels) {
      facs.forEach(f => {
        const u = U.unique(d[f].map(v => String(v)));
        lv[f] = f === year ? u.map(Number).sort((a, b) => a - b).map(String) : u.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      });
    }
    let p = 1 + covars.length + U.sum(facs.map(f => lv[f].length - 1));
    if (interact?.length === 2) p += (lv[interact[0]].length - 1) * (lv[interact[1]].length - 1);
    if (!levels && p >= n) throw new Error('模型參數過多，無剩餘自由度。請合併稀疏類別或減少變數。');
    if (p > 1000 || p * n > 25000000) throw new Error('設計矩陣過大，請檢查是否把連續欄位或作業編號選為類別。');
    const cols = [{ name: '(Intercept)', term: '(Intercept)', f: () => 1 }];
    facs.forEach(f => lv[f].slice(1).forEach(l => cols.push({ name: f + l, term: f, f: i => String(d[f][i]) === l ? 1 : 0 })));
    covars.forEach(c => cols.push({ name: c, term: c, f: i => d[c][i] }));
    const terms = [year].concat(factors, covars);
    if (interact && interact.length === 2 && interact.every(x => factors.includes(x))) {
      const [a, b] = interact; const tn = a + '×' + b;
      lv[a].slice(1).forEach(la => lv[b].slice(1).forEach(lb =>
        cols.push({ name: a + la + ':' + b + lb, term: tn, f: i => (String(d[a][i]) === la && String(d[b][i]) === lb) ? 1 : 0 })));
      terms.push(tn);
    }
    const X = new Array(n);
    for (let i = 0; i < n; i++) { const r = new Float64Array(cols.length); for (let j = 0; j < cols.length; j++) r[j] = cols[j].f(i); X[i] = r; }
    return { X, cols, terms, levels: lv, interactTerm: interact && interact.length === 2 ? interact[0] + '×' + interact[1] : null };
  }

  function subsetCols(X, keepIdx) { return X.map(r => { const o = new Float64Array(keepIdx.length); keepIdx.forEach((j, k) => o[k] = r[j]); return o; }); }

  /** 逐項移除檢定（同 R drop1；交互作用存在時，其主效應不列入） */
  function drop1(dm, y, type, full) {
    const out = [];
    const marginal = new Set();
    if (dm.interactTerm) dm.interactTerm.split('×').forEach(t => marginal.add(t));
    dm.terms.forEach(t => {
      if (marginal.has(t)) return;
      const idx = dm.cols.map((c, j) => c.term === t ? -1 : j).filter(j => j >= 0);
      const Xs = subsetCols(dm.X, idx);
      if (type === 'F') {
        const m = U.lm(Xs, y), dfT = full.rank - m.rank, ss = m.rss - full.rss;
        const F = (ss / dfT) / (full.rss / full.df);
        out.push({ 變數: t, 自由度: dfT, 平方和: U.round(ss, 2), F值: U.round(F, 2), p值: U.signif(U.pf_upper(F, dfT, full.df), 3) });
      } else {
        const m = U.glmBinom(Xs, y), dfT = full.rank - m.rank, lrt = m.deviance - full.deviance;
        out.push({ 變數: t, 自由度: dfT, 偏差減少: U.round(lrt, 2), p值: U.signif(U.pchisq_upper(lrt, dfT), 3) });
      }
    });
    return out;
  }

  function formula(resp, spec) {
    const t = ['factor(' + spec.year + ')'].concat(spec.factors.map(f => 'factor(' + f + ')'), spec.covars);
    if (spec.interact && spec.interact.length === 2) t.push('factor(' + spec.interact[0] + '):factor(' + spec.interact[1] + ')');
    return resp + ' ~ ' + t.join(' + ');
  }

  /** 固定全期最常見的實際類別組合，避免各欄眾數拼出未觀測組合。 */
  function newdataRows(d, spec, years) {
    const counts = new Map();
    for (let i = 0; i < d[spec.year].length; i++) {
      const key = JSON.stringify(spec.factors.map(f => d[f][i]));
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const mode = JSON.parse([...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : 1))[0]);
    const nd = { [spec.year]: years.map(String) };
    spec.factors.forEach((f, i) => nd[f] = years.map(() => mode[i]));
    spec.covars.forEach(c => nd[c] = years.map(() => U.mean(d[c])));
    return nd;
  }

  function checkFit(m, dm, label) {
    if (m.rank !== dm.cols.length) throw new Error(label + '變數共線或組合缺樣，請檢查海區、季別與年份的重疊，或移除重複變數。');
    if (m.converged === false || (m.converged && m.fitted.some(v => v < 1e-9 || v > 1 - 1e-9)))
      throw new Error('二項模型未穩定收斂或預測機率接近 0／1。請檢查完全分離與稀疏類別。');
  }

  function simPred(rng, model, dmFit, nd, spec, nsim) {
    const dn = design(nd, spec, dmFit.levels);
    const keep = model.keep, b = keep.map(j => model.coef[j]);
    const B = U.mvrnorm(rng, b, model.vcov, nsim);
    return dn.X.map(r => B.map(bb => { let s = 0; for (let k = 0; k < keep.length; k++) s += r[keep[k]] * bb[k]; return s; }));  // 年 × nsim
  }

  function stepwise(d, spec, method, lc) {
    const rows = []; const fac = [], cov = [];
    const run = (sp) => { const dm = design(d, sp); return U.lm(dm.X, lc); };
    let m = run({ year: spec.year, factors: [], covars: [], interact: [] });
    rows.push({ 模型: '年別', AIC: m.aic, R2: m.r2 });
    spec.factors.concat(spec.covars).forEach(v => {
      if (spec.factors.includes(v)) fac.push(v); else cov.push(v);
      m = run({ year: spec.year, factors: fac.slice(), covars: cov.slice(), interact: [] });
      rows.push({ 模型: '+ ' + v, AIC: m.aic, R2: m.r2 });
    });
    if (spec.interact && spec.interact.length === 2) {
      m = run({ year: spec.year, factors: fac.slice(), covars: cov.slice(), interact: spec.interact });
      rows.push({ 模型: '+ ' + spec.interact.join('×'), AIC: m.aic, R2: m.r2 });
    }
    return rows.map((r, i) => ({ 模型: r.模型, AIC: U.round(r.AIC, 1), 'R²': U.round(r.R2, 4), 'R² 增量': i ? U.round(r.R2 - rows[i - 1].R2, 4) : null }));
  }

  /**
   * CPUE 標準化主函數
   * @param tab  資料表（util.parseCSV 之結果）
   * @param o    { year, cpue, catchCol, effortCol, factors, covars, interact, method, nsim, seed }
   */
  FS.cpueStandardize = function (tab, o) {
    const rng = U.rng(o.seed || 123);
    const spec = { year: o.year, factors: o.factors || [], covars: o.covars || [], interact: o.interact || [] };
    const response = o.cpue ? [o.cpue] : [o.catchCol, o.effortCol];
    const need = [spec.year, ...spec.factors, ...spec.covars], fields = need.concat(response);
    if (fields.some(k => !tab.names.includes(k)) || U.unique(fields).length !== fields.length)
      throw new Error('請確認年別、漁獲量、努力量、CPUE 與解釋變數欄位未重複，並選用有效欄位。');
    if (spec.interact.length && (U.unique(spec.interact).length !== 2 || !spec.interact.every(k => spec.factors.includes(k))))
      throw new Error('交互作用須指定兩個相異且已選取的類別變數。');
    if (o.environment && !spec.covars.includes(o.environment)) throw new Error('漁海況比較變數須同時納入連續型變數。');
    if (!Number.isInteger(o.nsim) || o.nsim < 2 || o.nsim > 5000) throw new Error('請輸入有效的模擬次數（最多 5,000 次）。');
    const C = tab.cols, N = tab.n;
    const d = {}; need.forEach(k => d[k] = []); d['.cpue'] = [];
    const rejected = { 年別無效: 0, 漁獲或CPUE無效: 0, 努力量無效: 0, 解釋變數缺漏: 0 };
    const keep = [], annual = new Map();
    for (let i = 0; i < N; i++) {
      const y = C[spec.year][i], c = C[response[0]][i], effort = o.cpue ? 1 : C[o.effortCol][i];
      if (!Number.isSafeInteger(y) || y <= 0) { rejected.年別無效++; continue; }
      if (!Number.isFinite(c) || c < 0) { rejected.漁獲或CPUE無效++; continue; }
      if (!Number.isFinite(effort) || effort <= 0 || !Number.isFinite(c / effort)) { rejected.努力量無效++; continue; }
      if (need.some(k => C[k][i] == null || (spec.covars.includes(k) && !Number.isFinite(C[k][i])))) { rejected.解釋變數缺漏++; continue; }
      if (!annual.has(y)) annual.set(y, { catch: 0, effort: 0, obs: [], env: [], reference: 0 });
      const a = annual.get(y);
      a.catch += c; a.effort += effort; a.obs.push(c / effort);
      if (o.environment) a.env.push(C[o.environment][i]);
      need.forEach(k => d[k].push(spec.factors.includes(k) ? String(C[k][i]) : C[k][i]));
      keep.push(i);
      d['.cpue'].push(c / effort);
    }
    const n = d['.cpue'].length;
    if (n < 10) throw new Error('有效資料筆數不足（少於 10 筆）。');
    const cpue = d['.cpue'];
    const zero = cpue.filter(v => v === 0).length / n;
    const years = U.unique(d[spec.year]).sort((a, b) => a - b);
    if (years.length < 2) throw new Error('至少須有兩個有效年份才能比較年別指標。');
    const noCatch = years.filter(y => !annual.get(y).obs.some(v => v > 0));
    if (noCatch.length) throw new Error(noCatch.join('、') + ' 年無正值 CPUE。請檢查採樣與零漁獲，無法估計可靠的年別指標。');
    const nd = newdataRows(d, spec, years);
    for (let i = 0; i < n; i++) {
      if (spec.factors.every(k => nd[k][0] === d[k][i])) annual.get(d[spec.year][i]).reference++;
    }
    const out = { method: o.method, zero_rate: zero, n, year_col: spec.year, factors: spec.factors, covars: spec.covars,
      nsim: o.nsim, rawN: N, rejected, environment: o.environment || null,
      reference: spec.factors.concat(spec.covars).map(k => k + ' = ' + (spec.covars.includes(k) ? U.signif(nd[k][0], 5) : nd[k][0])).join('、') };
    let idxSim;
    if (o.method === 'lognormal') {
      let cst = 0, lc;
      if (zero > 0) {
        cst = 0.1 * U.mean(cpue.filter(v => v > 0)); lc = cpue.map(v => Math.log(v + cst));
        out.note = `資料含 ${(100 * zero).toFixed(1)}% 零值，已加常數 ${U.signif(cst, 4)}（正值平均之 10%）後取對數；零值比例高時建議改用 Delta 模型。`;
      } else { lc = cpue.map(Math.log); out.note = '資料無零值，直接取對數。'; }
      const dm = design(d, spec); const m = U.lm(dm.X, lc);
      checkFit(m, dm, "對數常態模型");
      const sim = simPred(rng, m, dm, nd, spec, o.nsim);
      idxSim = sim.map(r => r.map(v => Math.exp(v + m.s2 / 2) - cst));
      out.formula = [formula(cst ? 'log(CPUE + ' + U.signif(cst, 4) + ')' : 'log(CPUE)', spec)];
      out.anova_pos = drop1(dm, lc, 'F', m);
      out.fit_stats = [{ 項目: '樣本數', 數值: n }, { 項目: '調整後 R²', 數值: U.round(m.adjr2, 3) }, { 項目: 'AIC', 數值: U.round(m.aic, 1) },
                       { 項目: 'BIC', 數值: U.round(m.bic, 1) }, { 項目: '殘差標準差', 數值: U.round(m.sigma, 3) }];
      out.resid = { fitted: Array.from(m.fitted), resid: Array.from(m.resid) };
      out.stepwise = stepwise(d, spec, 'lognormal', lc);
    } else {
      if (zero === 0) throw new Error('資料沒有零值，不需使用 Delta 模型，請改用對數常態 GLM。');
      const always = years.filter(y => annual.get(y).obs.every(v => v > 0));
      if (always.length) throw new Error(always.join('、') + ' 年均為正值，二項模型的年別效應會分離。請檢查資料與分層。');
      const pa = cpue.map(v => v > 0 ? 1 : 0);
      const dmB = design(d, spec); const mb = U.glmBinom(dmB.X, pa);
      const dp = {}; Object.keys(d).forEach(k => dp[k] = d[k].filter((_, i) => cpue[i] > 0));
      const lcp = dp['.cpue'].map(Math.log);
      const yp = U.unique(dp[spec.year]); if (yp.length < years.length) throw new Error('部分年份沒有正值 CPUE，無法以 Delta 模型估計，請合併年份或改用對數常態 GLM。');
      const dmP = design(dp, spec, null); const mp = U.lm(dmP.X, lcp);
      checkFit(mb, dmB, '二項模型');
      checkFit(mp, dmP, '正值模型');
      if (spec.factors.some(f => dmP.levels[f].length !== dmB.levels[f].length))
        throw new Error('部分類別完全沒有正值 CPUE，請檢查或合併分層。');
      const sb = simPred(rng, mb, dmB, nd, spec, o.nsim), sp = simPred(rng, mp, dmP, nd, spec, o.nsim);
      idxSim = sb.map((r, i) => r.map((v, s) => (1 / (1 + Math.exp(-v))) * Math.exp(sp[i][s] + mp.s2 / 2)));
      out.formula = [formula('出現與否', spec), formula('log(CPUE)', spec)];
      out.anova_bin = drop1(dmB, pa, 'Chisq', mb);
      out.anova_pos = drop1(dmP, lcp, 'F', mp);
      out.note = `零值比例 ${(100 * zero).toFixed(1)}%：第一步以二項 GLM 估計出現機率，第二步以對數常態 GLM 估計正值 CPUE，兩者相乘為標準化指標。`;
      out.fit_stats = [{ 項目: '總樣本數', 數值: n }, { 項目: '正值樣本數', 數值: lcp.length }, { 項目: '零值比例', 數值: (100 * zero).toFixed(1) + '%' },
                       { 項目: '二項模型 AIC', 數值: U.round(mb.aic, 1) }, { 項目: '正值模型 調整後 R²', 數值: U.round(mp.adjr2, 3) },
                       { 項目: '正值模型 AIC', 數值: U.round(mp.aic, 1) }, { 項目: '正值模型 BIC', 數值: U.round(mp.bic, 1) }];
      out.resid = { fitted: Array.from(mp.fitted), resid: Array.from(mp.resid) };
      out.stepwise = stepwise(dp, spec, 'delta', lcp);
    }
    if (idxSim.some(xs => xs.some(v => !Number.isFinite(v) || v <= 0)))
      throw new Error('標準化抽樣出現非正值或無效值，無法計算 log SE。請檢查稀疏分層，有零值時可比較 Delta 模型。');
    // 每次模擬各自規格化，保留年別係數間的共變異。絕對值與相對值分開摘要。
    const scales = Array.from({ length: o.nsim }, (_, j) => U.mean(idxSim.map(row => row[j])));
    const idx = years.map((year, i) => {
      const a = annual.get(year), s = idxSim[i], rel = s.map((v, j) => v / scales[j]);
      const [lci, std, uci] = U.q3(s);
      const [lci_rel, std_rel, uci_rel] = U.q3(rel);
      return { year, std, lci, uci, std_rel, lci_rel, uci_rel, log_se: U.sd(rel.map(Math.log)),
        nominal: U.mean(a.obs), pooled: o.cpue ? null : a.catch / a.effort, n: a.obs.length, referenceN: a.reference,
        zeros: a.obs.filter(v => v === 0).length };
    });
    const sn = U.mean(idx.map(r => r.nominal)), sc = U.mean(idx.map(r => r.std_rel));
    idx.forEach(r => { r.nominal_rel = r.nominal / sn; r.std_rel /= sc; r.lci_rel /= sc; r.uci_rel /= sc; });
    out.index = idx;
    if (o.environment) {
      // 限定兩次配適都使用完整模型的資料列，避免缺值改變年別組成。
      const subset = { names: fields, n, cols: Object.fromEntries(fields.map(k => [k, keep.map(i => C[k][i])])) };
      const base = FS.cpueStandardize(subset, { ...o, environment: null, covars: spec.covars.filter(k => k !== o.environment) });
      out.comparison = idx.map((r, i) => {
        const a = annual.get(r.year), ref = nd[o.environment][0], min = U.min(a.env), max = U.max(a.env);
        const without = base.index[i].std_rel;
        return { 年: r.year, 作業筆數: r.n, 年均值: U.mean(a.env), 最小值: min, 最大值: max, 未納入: without,
          納入後: r.std_rel, '指標變動(%)': 100 * (r.std_rel / without - 1), 全期均值位置: ref < min || ref > max ? '超出該年範圍' : '範圍內' };
      });
    }
    return out;
  };
})(typeof self !== 'undefined' ? self : globalThis);
