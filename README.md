# 月股池监控 APP 与量化研究

> 技术研究用途，不构成投资建议；市场有风险，投资需谨慎。

一个面向 A 股「月股池」的实时监控 APP + 首板量化研究工具集。APP 为 Android WebView 壳 + 静态 H5（`app/` 为源码，`android/app/src/main/assets/` 为打包副本），数据链路在 `data/`，通达信桥接在 `tdx_bridge/`。

## 目录结构

| 目录 | 说明 |
|---|---|
| `app/` | H5 前端源码：行情、预警、板块、风控、连板研究等页面 |
| `android/` | Android 壳工程（WebView + 后台服务 + 通知），详见 `android/README.md` |
| `data/` | 量化研究脚本：首板进二板连板预测、炸板风险、分时策略、每日自动刷新 |
| `tdx_bridge/` | 通达信条件预警 / 股池同步桥接服务，详见 `tdx_bridge/README.md` |
| `*.html` | 各专题研究报告（连板、炸板、分时、卖出策略等） |

## 连板预测数据链路

`data/` 下的脚本按序执行（需先在本机通达信下载日线数据到 `D:/new_tdx/vipdoc`）：

```bash
python data/fetch_5m_onemonth.py --force   # 5分钟分时（新浪）
python data/build_lian2_dataset.py          # 构建首板数据集
python data/build_lian2_score.py            # 连板预测分
python data/enrich_lian2_intraday.py        # 分时与二板风险
python data/finalize_lian2.py               # 整合为 lian2_final.json
python data/render_lian2_report.py          # 生成研究报告
```

日常增量刷新可直接跑 `python data/daily_refresh.py`（自动检测新交易日，无新数据则跳过）。

## 构建 APK

1. 复制 `android/local.properties.example` 为 `android/local.properties`，改 `sdk.dir` 为本机 Android SDK 路径。
2. 需要 JDK 17 + Gradle 8.2.1 + Android SDK 34（本仓库不含这些工具链）。
3. 在 `android/` 下执行 `gradle assembleRelease --no-daemon`，产物在 `android/app/build/outputs/apk/release/`。

签名用自有 keystore（本仓库不含密钥文件 `android/signing/yueguco.jks`）。

## 说明

- `.gitignore` 已排除工具链、APK、本机配置、通达信本地数据与 ERP 业务数据。
- `tools/`（JDK/Gradle/SDK 压缩包）与 `*.apk` 不入库，需自行准备。
- `D:/new_tdx/` 为通达信本地数据目录，不入库。
