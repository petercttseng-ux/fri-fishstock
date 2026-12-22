# FRI-FishStock 漁業資源評估系統（網頁版）

農業部水產試驗所 FRI-FishStock 漁業資源評估系統之瀏覽器版本。**所有運算於使用者瀏覽器內執行，資料不會上傳至任何伺服器**，不需安裝任何軟體。

🔗 **線上使用：https://petercttseng-ux.github.io/fri-fishstock/**

## 功能
| 分頁 | 方法 | 主要輸出 |
|---|---|---|
| ② CPUE 標準化 | 對數常態 GLM、Delta（二項＋對數常態）GLM，類別／連續共變數與交互作用 | 標準化指標與 95% 信賴區間、ANOVA、因子貢獻、殘差診斷；可送入 ⑤ |
| ③ 體長頻度分析 | ELEFAN（遺傳演算法）、Bootstrap、經驗式 M（Then、Pauly）、體長轉換漁獲曲線 | L∞、K、φ′；Z、F、E；Lopt 與 Froese 體長指標 |
| ④ 漁獲量模型 | CMSY 蒙地卡羅法（僅需漁獲量） | r、k、MSY、B/Bmsy、H/Hmsy、Kobe 圖 |
| ⑤ 生物量模型 | 依 JABBA 模型架構之貝氏狀態空間剩餘生產量模型（Schaefer、Fox、Pella-Tomlinson） | 估計值、診斷檢核表（Geweke、Heidelberger–Welch、R̂、runs test、RMSE、Mohn's ρ、MASE）、Kobe 圖、回溯分析、漁獲量情境風險表 |

各分頁可下載 Excel 結果，並可「生成評估報告（PDF）」：章節參考日本水產廳「國際漁業資源の現況」，資源狀態、將來預測、資源評估建議與摘要表依分析結果自動撰寫，於瀏覽器列印為 A4 PDF。

## 1.1.0 版使用說明

**漁海況敏感度**　進入 ② 載入範例，保留預選的 Delta 模型及葉綠素，執行標準化，再開啟「漁海況比較」。自有作業日誌可選擇海溫、水深或其他連續欄位。含與不含該變數的兩個模型使用同一批完整紀錄。年別差異是模型敏感度，無法由此推論環境因果或最適漁場。詳見 [Hoyle et al. (2024)](https://doi.org/10.1016/j.fishres.2023.106860)。

- 名目 CPUE 為有效作業比率的算術平均。以漁獲及努力量輸入時另列總漁獲／總努力。缺報或努力量非正會排除並計數。
- 固定最常見的實際類別組合與全期連續變數平均。逐次模擬除以各次的年別平均，再將中位數與區間依同一常數縮放。轉給 ⑤ 的 log SE 取相對指標模擬值的對數標準差。各年觀測誤差仍按獨立處理，未傳遞完整共變異矩陣。
- ③ 以完全加入漁場後的下降段估計 Z，採 t 區間。Z 小於 M 時保留警示，F 與 E 不列估計。區間以成長參數、迴歸段固定為條件。參考 [FAO 漁業資源評估手冊](https://www.fao.org/4/x6845e/x6845e04.htm)。
- ④ 與 ⑤ 每年一列，漁獲必須完整且順序連續。介面會依年排序。⑤ 的豐度指標未觀測時填 NA，有觀測時應大於 0。選用標準誤檔時第一欄為年份，其他欄與指標同名並填 log SE。
- ④ 的 Kobe 比例取可行組合中 r 不低於中位數者。⑤ 的 Kobe 機率取配對事後抽樣。兩者皆以年收穫率 H = C/B 表示漁撈壓力，與瞬時漁獲死亡率 F 有別。為維持程式相容性，內部仍保留 FFmsy、P_F 等鍵名。
- ⑤ 為瀏覽器版 JABBA 架構實作，使用 Metropolis-within-Gibbs。每條鏈分開執行 Geweke 與 Heidelberger–Welch 檢核。回溯時截斷漁獲、指標、標準誤，以當時可見資料重建預設先驗，使用快速設定重新估計，再做一步預測。MASE 使用對數尺度，同一組相鄰年度觀測配對與沿用前一年指標的預測誤差比較。此處的回溯不重新配適上游 CPUE 模型。
- 情境預測第一年年初生物量由最後一年實際漁獲決定。自第二年開始反映替代漁獲量。表列累積觸及 0.001 K 計算下限的比例，請避免將其解釋為滅絕機率。系統不自動選定可接受風險或建議配額。

網頁「關於」保留 1.0 版單一模擬案例與 R 版的歷史比對。1.1 版修改規格化、診斷與回溯流程，正式應用請另以目標資源資料獨立驗證。

## 目錄
```
index.html          介面
js/core/            運算引擎（util、cpue、lfq、cmsy、spm），可於瀏覽器與 Node.js 執行
js/worker.js        Web Worker（平行運算）
js/charts.js        圖表（Plotly）
js/report.js        評估報告
js/app.js           介面流程
data/               範例資料（模擬資料，非真實漁業資料）
vendor/             Bootstrap、Plotly.js、SheetJS
test/               引擎測試：node test/t_cpue.js、t_lfq.js、t_spm.js
```
本機執行 `node --test test/assessment.test.js` 檢查資料、估計值、回溯及報告。執行 `node test/t_spm.js` 驗證完整的雙鏈與五次回溯，`node test/t_big.js` 進行大樣本壓力測試。推送至 `main` 後，GitHub Actions 先執行引擎測試，通過後自動部署至 GitHub Pages。

## 授權
本系統程式碼以 GNU GPL 第 3 版釋出（見 `LICENSE`）。第三方元件：Bootstrap（MIT）、Plotly.js（MIT）、SheetJS CE（Apache-2.0），授權檔見 `vendor/`。演算法參考 TropFishR（GPL-3）、JABBA（EUPL-1.2）、GA、coda；本系統為獨立撰寫之 JavaScript 實作。未使用、參考或檢視任何商業軟體之原始碼。

模型結果僅供科學研究與管理參考，正式評估須經同儕審查。
