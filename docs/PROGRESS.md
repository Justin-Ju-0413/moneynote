# MoneyNote 进度日志

> P0 执行记录,最新在前。每项落地后勾选 `docs/ROADMAP.md` 对应条目。

---

## 2026-12-13

- [#56](https://github.com/Justin-Ju-0413/moneynote/pull/56) 与 [#57](https://github.com/Justin-Ju-0413/moneynote/pull/57) 已合入，主分支通过 431 个单测和 27 个浏览器测试。
- v1.13 候选补齐 AI 输出格式兼容、建议目标核验、合并预览、重复结果过滤、学习规则保护和可选的导入分类记忆。模型请求仅使用模拟响应验收，未使用真实账单或真实密钥。见[实施记录](superpowers/plans/2026-12-13-ai-reliability.md)。

## 2026-12-12

- [#55](https://github.com/Justin-Ju-0413/moneynote/pull/55) 已合入，v1.11 主分支通过 422 个单测和 22 个 Chromium 测试。
- v1.12 候选新增快速记账与再记，明细按收支方向、日期、金额、分类和备注查询。本机月报可导出并打开相关交易。数据库继续使用 v15。见[实施记录](superpowers/plans/2026-12-12-daily-ledger.md)。

- 合并 [#52](https://github.com/Justin-Ju-0413/moneynote/pull/52)、[#53](https://github.com/Justin-Ju-0413/moneynote/pull/53)、[#54](https://github.com/Justin-Ju-0413/moneynote/pull/54)。各批合并前检查了最新提交的 quality、e2e 和文件差异，已由 #52 整合的 #29 与 #51 关闭。
- v1.11 候选支持本机草稿续办、异常筛选、历史回执和部分撤销。数据库 v15 仅增加两张表，旧流水保留原样。见[实施记录](superpowers/plans/2026-12-12-import-history.md)。
- 版本号、变更日志和 GitHub Release 分别维护。候选版本未打标签。

## 2026-08-11

### AI 学习进化本地识别（learningRules + 匹配链 + 关键词提炼）

> 让 LLM 判断和用户纠正沉淀为本地规则（learningRules 表），本地识别越来越准、LLM 调用越来越少。9 任务全完成，见 `docs/superpowers/plans/2026-08-10-ai-learning-rules.md`；随 v1.3.0 发布。

- **feat(db)** `learningRules` 表（DB v12 + 类型 + 备份）——商户→分类映射，manual 优先于 llm
- **feat(nlp)** `learningRules` 核心服务：读写 / 优先级 manual>llm / hitCount 累加 / 关键词提炼（manual≥1、llm≥3、≥2 字、剥离渠道前缀）
- **fix(nlp)** `matchCategory` 接入 `db.categories.keywords`（修复分类关键词编辑不生效）
- **feat(nlp)** 匹配链 `classifyWithChain`：学习规则精确匹配 → 关键词（自定义+内置）→ low 交由 LLM 的统一入口
- **feat(nlp)** 聊天解析接入匹配链 + LLM 高置信度结果沉淀学习规则（`parseInput` async 化）
- **feat(import)** 账单导入接入匹配链 + LLM 分类结果沉淀（`learningCount` 计数）
- **feat(hooks)** 3 处用户纠正触发学习：聊天确认 / EditDialog 改分类 / AI 工作台采纳建议
- **feat(ui)** 设置页学习规则管理（可见来源/命中次数/可删除）+ E2E `learning.spec.ts`
- **fix** 学习规则失败隔离 + 删死导出 + 关键词剥离后缀取核心词
- **发布**：squash 合并 PR #10，tag v1.3.0（含 08-05 E2E 迭代，此前未发 release）
- **docs**：ROADMAP v2 刷新——基于代码级审计重排任务（A 巩固质量 / B 学习规则进化 / C 规模化与架构 / D 北极星），单测基线更新为 196 用例

### A 层 · 巩固质量（4 任务全完成）

> 见 `docs/superpowers/plans/2026-08-11-a-layer-quality.md`。单测 196 → 212，E2E 6 spec 全绿。

- **feat(llm)** P1-4：`aiMapper` 并入 llm 层——`mappingTask` 描述符（`src/llm/mapping.ts`）+ prompt 搬家 `mappingPrompt.ts`，删 `bill-analyzer/aiMapper.ts` + `aiPrompt.ts`，对外 API 零变化（+9 单测）
- **feat(llm)** P1-3：Prompt 版本化——`PROMPT_VERSIONS`（parse/batch/audit/chat/mapping）+ `promptVersionKey`；classificationCache（`::v{batch}`）与 auditCache（`::v{audit}`）键入版本，改 prompt 自动失效（+7 单测）
- **ci** E2E 进 CI——`e2e` job（build → playwright install chromium → test），失败上传 playwright-report；`reuseExistingServer: !process.env.CI`；删游离副本 `learning.spec 2.ts`
- **feat(scripts)** 发布自动化 `scripts/release.mjs`（bump → 双处版本同步 → CHANGELOG 校验 → tag → gh release，`--dry-run` 预览）；修复破损 tag ref `refs/tags/v1.3.0 2`（全零 id）
- **chore** `.gitignore` 补 `.zcode`（工具目录）；清理 10 个「 2」后缀 iCloud 同步冲突副本（逐字节相同的未跟踪文件）

### B 层 · 学习规则进化（4 任务全完成）

> 见 `docs/superpowers/plans/2026-08-11-b-learning-rules.md`。单测 212 → 230，E2E 6 spec 全绿。

- **feat(nlp)** B1 匹配增强——包含匹配补归一化（规则剥渠道前缀后参与 `text.includes(core)`）+ 核心词 ≥2 字下限（防单字误命中）+ 核心词长度优先
- **feat(nlp)** B3 命中计量——`LearningRule` 加 `matchCount`/`lastHitAt`（无 DB 迁移）；`classifyWithChain` 命中即计量，失败隔离不打断识别
- **feat(nlp)** B2 冲突与衰减——`deriveCoreWord`/`revokeKeyword`（删规则/改判时从分类 keywords 撤回提炼词，防残留冲突）；llm→manual 升级 hitCount 重置 1（语义=用户确认次数）；`cleanupColdRules` 手动清理 180 天未命中规则
- **feat(ui)** B3 可视化——统计条「N 条规则 · 累计命中 X 次 · 约节省 X 次 LLM 调用」+ 行内命中次数/最近命中时间 + 冷清理入口（ConfirmDialog）
- **feat(nlp)** B4 独立导出/导入——`exportLearningRules`/`importLearningRules`（JSON v1，merchant 已存在**跳过**，非法行跳过计数）；设置页导出/导入按钮 + 隐私提示
- **fix(e2e)** 新增 JSON 导入 input 与 CSV 导入 input 选择器二义性，import.spec 定位器按 accept 收窄

### C 层第一批 · AI 效率与成本（C3 + C2-a + C6）

> 见 `docs/superpowers/plans/2026-08-12-c-layer-efficiency.md`。单测 230 → 247，E2E 6 spec 全绿。

- **feat(llm)** C3 成本可观测——`llmChat` 解析 `data.usage` 透传；`llmUsage` 表（DB v13）；`runTask` 统一咽喉记录（parse/batch/audit/chat/mapping 全覆盖，usage 缺失零影响）；设置页「本月 LLM 用量」展示（调用次数/输入/输出 tokens）+ 90 天惰性清理
- **feat(perf)** C2-a LLM 并发池——`runPool` 工具（限流 2 + 保序回调 + 异常隔离）；AI 工作台分块与账单导入批次并行化（结果按下标回写，输出与串行一致）
- **feat(import)** C6 分类规则收敛——删 `ALIPAY_CATEGORY_MAP`（与模板 sourceCategoryMap 逐字节重复）；通用模板驱动分支修复死代码（columnIndex → columnMappings 查 normalizedHeader → fields 取值），无模板时退化走匹配链
- **记档后续批**：C1 Repository / C2-b（去重分桶、明细搜索分页）/ C4 json_schema（DeepSeek 不支持，需 provider 能力开关）/ C5 加密审计 / C7（BillSource string + OCR）

### C 层第二批 · 去重与搜索性能 + 加密审计（C2-b + C5）

> 见 `docs/superpowers/plans/2026-08-12-c-layer-batch2.md`。单测 247 → 258，E2E 6 spec 全绿。

- **refactor(dedup)** C2-b-1 时间窗分桶——`detectDuplicates` 模糊阶段按窗口键分桶（O(n²)→桶内，SAME_DAY/MONTH/WEEK/QUARTER/YEAR/null）；防御性同号剪枝守卫（跨零保守继续比较）。**设计核查**：计划初稿「跨零漏对 bug」经数值验证为误报（j>i 不变式保证 b≥a，|b-a| 线性单调），已诚实修正定位为分桶优化 + 防御守卫
- **feat(history)** C2-b-2 明细页筛选态分页 + 搜索防抖——`filterTransactions` 纯函数抽取（+5 单测）；筛选态 `.slice(0, visibleCount)` + 触底加载；300ms 防抖（输入即时渲染）
- **feat(security)** C5 加密审计——威胁模型文档 `docs/specs/2026-08-12-crypto-threat-model.md`（防明文泄露 ✓ / 防本机读取 ✗ / 损坏显式化）+ D5 用户密码派生迁移路线；`decryptApiKey` 非法密文**抛错**（不再静默返回 ''），`useLLMSettings` try/catch 告警不卡 loading（+3 单测）

### C1 · Repository / 状态层（C 层最后一批）

> 见 `docs/superpowers/plans/2026-08-12-c1-repository.md`。单测 258 → 267，E2E 6 spec 全绿。

- **feat(db)** repository 层 `src/db/repos/`：transactions（recent/date range/全量/type+date range/add/update/delete/countByCategory）+ categories + stats 纯函数（`computeRangeStats` 从 useStats useMemo 提取、`sumAmount`），+9 单测
- **refactor(hooks)** 6 hook 收口：useTransactions（删死代码 `getTransactionsByDateRange`，repo 保留）/ useStats / useCategories / useChat buildContext（5 次 db 访问 → repo）/ useDedup / useAIWorkspace 全表改调 `getAllTransactions`
- **refactor(pages)** 4 页面收口：BudgetPage（type+date 索引 + 纯函数聚合，删页面内重复 reduce）/ HistoryPage / AIWorkspacePage / SettingsPage
- **净效果**：transactions 全量 toArray 6 处 → repo 单入口；月收支统计 4 份重复实现 → `computeRangeStats` 单一真源；为 D 层同步提供统一数据访问边界
- **记档**：C7（BillSource string + OCR）；budgets/settings/chatMessages 等单 hook 专属表 repo 化留待 D 层同步时统一

---

## 2026-08-05

### P1-7 测试补齐 + Playwright E2E

> 单测 117 -> 169(+52:本次 +49 = backup 8 / import 6 / db CRUD 7 / templateMatcher 9 / NLP 子模块 19,另 +3 为 v1.2.0 期间 spreadsheet 等用例计入基线),Playwright E2E 5 spec 全绿,lint 0 / build 通过 / tsc 干净。
> E2E 走本地 `npm run test:e2e`,不进 CI。**P1-7 勾选**。

- **test(e2e)** Playwright 5 spec 覆盖核心流:首页聊天记账 record/modify/delete 全链路、支付宝 CSV 导入、AI 工作台综合审计+应用、智能查重合并去重;LLM 请求经 `page.route` 拦截 `**/chat/completions`,按 system prompt 标识分发 mock 响应(parse/batch/chat/audit),零生产代码改动
- **fix(nlp)** 测试驱动发现并修复:`categoryMatcher` 置信度阈值 15 -> 12(2 字关键词如「打车」「工资」此前永远无法 high,与 10+len 公式矛盾;消费者仅区分 low/非 low,行为零变化)
- **chore** 版本号统一 1.3.0(package.json + APP_VERSION)+ CHANGELOG 1.3.0 段 + 本迭代记录;ROADMAP P1-7 勾选

---

## 2026-07-23

### 测试驱动的迭代:9 项修复 + 版本管理 + PWA(基于全量测试报告)

> 触发:对 6 页面 + 聊天记账 + 移动端做端到端实测,产出 11 项问题分级,逐项修复。
> 单测 87 -> 117(+30),lint 0 / build 通过 / 首屏 gzip ~177kB。8 个 commit,合并 main,打 tag v1.1.0。

- **fix(llm)** `09558b5`:endpoint /v1 归一化,避免用户粘贴带 /v1 的地址双拼致 404(原错误被映射成「模型不存在」误导)。+10 单测。
- **perf** `66b6156`:统计聚合走 [type+date] 复合索引(useTransactions 月收支、useChat.buildContext 去全量 toArray);顺手修 todayExpense UTC 时区 bug(UTC+8 凌晨误判为昨天致今日支出 ¥0)。
- **fix(security)** `90f7dfc`:crypto 去掉 Base64 静默降级(失败抛错不存明文,decrypt 保留兼容旧数据);xlsx@0.18.5 原型污染+ReDoS 换 @e965/xlsx@0.20.3(API 兼容)。+6 单测。
- **fix(nlp)** `956958b`:amountExtractor P1 模式 matchedText 吞助词「了」致备注残缺(「午餐吃了34」->「午餐吃」),配 group:1 保留助词。+10 单测。
- **feat(db)** `3683558`:schema 迁移框架(ROADMAP P1-6)--upgrade() 用法注释 + fake-indexeddb 契约单测(13 表 / CRUD / [type+date] 索引)。+4 单测。
- **feat(ui)** `a0fd22f`:HistoryPage 分类 chip 加支出/收入 tab;EditDialog 加收支类型 toggle;ConfirmDialog 替代 6 处 native confirm;SettingsPage.handleTest 加 try/catch。
- **chore** `2c425c7`:版本管理基建--.gitattributes(强制 LF)+ CHANGELOG.md(Keep a Changelog)+ GitHub Actions CI(lint+test+build)+ 版本号 1.0.0->1.1.0。**P1-6 勾选**。
- **feat(pwa)** `62b491a`:registerType autoUpdate->prompt + UpdatePrompt 组件,已安装用户可感知新版本(版本管理的用户体验闭环)。
- **发布**:feat/chat-homepage fast-forward 合并 main(93bb549..62b491a),打 tag v1.1.0 并推送。Release / 分支保护待用户在 GitHub 网页完成(需认证)。

### ROADMAP 勾选

- [x] P1-6 Dexie 迁移框架(本次)
- 其余测试发现的修复(endpoint/时区/nlp/UI/confirm/PWA/版本管理)不在 ROADMAP 显式列,记入本日志。

---

## 2026-07-15

### P0-1 Lint 清零 ✅

- **结果**:lint 18 问题(16 错 2 警)-> **0**;单测 27/27 过;`tsc -b && vite build` 通过
- **commit**:`b4a1f31`(分支 `p0-cleanup`)
- **改了什么**:
  - 拆分 `Toast.tsx` -> 新建 `toast-context.ts`(`useToast`/context/类型 与 `ToastProvider` 组件分文件,消除 `react-refresh/only-export-components`)
  - 抽出 `roleLabels.ts`(`getRoleLabel`/`ROLE_OPTIONS` 与 `ColumnMappingDialog` 分文件;`TemplateDetailDialog` 改引用路径)
  - `ColumnMappingDialog`:`useMemo` 内 `setState` + 早返回在 hook 之前(违反 rules-of-hooks)-> render 期 prev-tracking + 所有 hook 前置
  - `EditDialog` / `SettingsPage`(config 初始化):effect 内 `setState` -> render 期 prev-tracking(React 「adjust state during render」模式)
  - `useBillTemplateLearning`:render 期读 `fileRef.current` -> 改 `useState`(`ref` 退出该 hook)
  - `SettingsPage`:`handleImportClick`(读 `fileInputRef.current`)从 render 期 `settingItems` 数组移出,直接挂 `onClick`(满足 React Compiler `react-hooks/refs`)
  - `AIWorkspacePage` / `HistoryPage`:`useLiveQuery(...) ?? []` -> 稳定 `EMPTY_TRANSACTIONS`(消除 exhaustive-deps)
  - `analyzer.ts` / `import.ts`:`let text = ''` -> `let text: string`(no-useless-assignment)
  - `eslint.config.js`:加 `argsIgnorePattern: '^_'` 等(保留 `universalParser` 的 `_dateFormat` 占位,留给 P2 日期解析增强)

### P0-2 导出修复 ✅

- **结果**:CSV 加 BOM+RFC4180 引号转义;JSON 加 schemaVersion;单测 +8(35->35 含其他)
- **commit**:`3889816`
- **改了什么**:
  - `export.ts`:新增 `csvField` 按 RFC 4180 转义(字段含逗号/引号/换行->双引号包裹+内部引号双写),替代原「全角逗号替换」hack;加 UTF-8 BOM、CRLF 换行
  - `exportToJSON` 包一层 `{ schemaVersion:1, app, exportedAt, transactions }`,为 P1 迁移框架铺路
  - 新增 `export.test.ts` 8 条(BOM/CRLF/转义/schemaVersion)
  - 注:导出 JSON 暂无恢复消费方,改结构安全;未来恢复需兼容裸数组旧格式

### P0-4 硬去重快速路径 ✅

- **结果**:`detectDuplicates` 加 O(n) 硬去重预筛;单测 +3(38);lint 0
- **commit**:`9a6367a`
- **改了什么**:
  - `dedup.ts` 改两阶段:① 按 `amount|date|note` 哈希分组,O(n) 发出精确重复对(similarity=1);② 模糊 O(n²) 阶段跳过已发出的精确对
  - 行为不变(三字段全等的对原本也算出 1.0),仅提速;大库多重复时收益明显
  - 补 3 个测试:三笔全同发 3 对 / 不重复发出 / 精确+模糊并存

### P0-5 PWA 补图标 ✅

- **结果**:manifest 引用的 192/512/apple-touch-icon PNG 补齐;构建 precache 22->25
- **commit**:`dba4a4b`
- **改了什么**:
  - 新增 `scripts/generate-icons.mjs`:用 sharp 从 `favicon.svg` 光栅化为 192/512/180 三尺寸 PNG(可复现再生)
  - sharp 加为 devDep
  - **附带发现**:`npm audit` 报 `xlsx@0.18.5` 高危(原型污染 + ReDoS),为既有依赖债、npm 上无修复版本(SheetJS 已迁自家 CDN),留待单独处理(可换 `@e965/xlsx` 或 CDN 版)

### P0-6 静默错误可观测 ✅

- **结果**:5 处关键路径静默 catch 改为结构化 `warn`;lint 0
- **commit**:`77a201e`
- **改了什么**:
  - 新增 `src/utils/log.ts`:统一 `[MoneyNote]` 前缀的 `warn`/`error`,为未来遥测留接入点
  - 5 处 `catch { noop }` 改 `log.warn`:billClassifier 缓存读/写、universalParser 过滤规则/清洗前缀正则无效、templateMatcher 统计更新
  - 保留静默:4 处 JSON.parse 三层 fallback(正常控制流)、db/index.ts 内置模板回填(init 守卫,有注释)

### P0-3 删 legacyParse + 统一 CSV 解析 ✅

- **结果**:移除 300+ 行 `@deprecated` legacyParse;3 份 parseCSVLine 合并;precache 1383.81->1379.26 KiB;lint 0 / 单测 38 / 构建通过
- **commit**:`e3dc1f3`
- **改了什么**:
  - 新增 `src/utils/csv.ts`,analyzer/universalParser 改 import 并删本地副本,import.ts 删 legacyParse 后不再需要
  - `parseBillFile` 5c 由「静默走旧解析器兜底」改为明确抛错:无法识别格式时要求完成列映射学习
  - 移除 legacyParse / legacyDetectExcelSource / legacyParseAlipayCSV / legacyParseWeChatExcel / legacyParsePingAnExcel
  - `ParseResult.matchType` 去掉 `'legacy'`(内置模板已在 5a 覆盖三来源标准格式)
  - **行为变化**:仅「非标准格式 + 用户取消学习」窄场景,原先隐藏兜底导入 -> 现明确报错(更可预期)

### P0 进度总览

| 项 | 状态 |
|---|---|
| P0-1 Lint 清零 | ✅ |
| P0-2 导出修复(CSV BOM/转义 + JSON schemaVersion) | ✅ |
| P0-3 删 legacyParse + 统一 CSV 解析 | ✅ |
| P0-4 硬去重快速路径 | ✅ |
| P0-5 PWA 补图标 | ✅ |
| P0-6 静默错误可观测 | ✅ |

**P0 全部完成 🎉** — lint 0 / 单测 38(原 27)/ 构建通过。基线已拉回全绿。`p0-cleanup` 分支可合并到 main 后进入 P1 架构升级。

---

## P1 架构升级(进行中)

### P1-1 LLMClient 统一抽象 ✅

- **结果**:4 份重复 fetch 收敛为 `llmChat`;LLM 层可测(+13 单测);lint 0 / 单测 51 / 构建通过
- **commit**:`2842d56`(分支 `p1-architecture`)
- **改了什么**:
  - 新增 `src/llm/client.ts`:`llmChat` 统一 fetch + 错误映射(offline/config/timeout/network/http),OpenAI 兼容为基,Provider 适配器可在此扩展;`__setLLMTransport` 可注入 transport 作 mock 边界
  - `service.ts` 的 callLLM/callLLMBatch/runLLMAudit + `aiMapper.ts` 的 callLLMForMapping 全部改用 llmChat,删除 4 份重复 URL/Bearer/状态码/超时
  - 行为保持:签名/返回形状不变;offline 判断改 `=== false`(浏览器不变,兼容测试环境);runLLMAudit 空 content 仍当 `'{}'` 解析
  - HTTP 错误文案统一短句('API Key 无效' 等,原 callLLM 长句并入)
  - 新增 `client.test.ts` 13 条

### P1-2 Task 注册抽象 ✅

- **结果**:3 个 llm 层 AI 任务(单条解析/批量分类/审计)收敛为 `runTask` 调度;新任务只需提供 `TaskDescriptor` 描述符,零改调度;lint 0 / 单测 73(8 文件)/ 构建通过
- **commit**:见本分支 `p1-2-task-registry`
- **改了什么**:
  - 新增 `src/llm/task.ts`:`TaskDescriptor<I,O>{ name, buildMessages, chatOptions, parse, validate?, fallback?, onEmpty? }` + `runTask`。骨架统一「构建消息 -> llmChat -> 错误守卫 -> 解析 -> 校验 -> 回退」;`__setLLMTransport` 仍为 mock 边界
  - `service.ts`:callLLM/callLLMBatch/runLLMAudit 改写为 `runTask` 薄封装,内联 `parseTask`/`batchTask`/`auditTask` 三个描述符;`testLLMConnection`/`redactTransaction`/`heuristicSuggestions` 保持不变
  - **行为保持(关键)**:公共签名与返回形状不变;`'empty'`/`'parse'` 错误串保留(useNLPInput 依赖该区分决定静默/上报);审计始终返回 suggestions(errorKind/空/零建议均走 heuristic);errorKind 回退带 error,解析/校验失败回退不带 error(审计语义)
  - `onEmpty: 'parse'` 仅审计用(空 content 交 parse 当 `'{}'`,与原实现一致);其余任务空 content 直接 `error='empty'`
  - `index.ts` 导出 `runTask`/`TaskDescriptor` 等供 P1-4 bill-analyzer 接入
  - 新增 `task.test.ts` 11 条(覆盖 errorKind/empty/onEmpty=parse/parse-null/validate-fail/fallback/chatOptions 透传)+ `service.test.ts` 10 条(锁定三个公共函数契约)
  - **遗留**:bill-analyzer 的 `aiMapper` 仍手写守卫,待 P1-4 并入 llm 层时迁移为 `mappingTask` 描述符(届时 `parseMappingResponse` 与 `parseBatchResponse` 的三层 JSON 提取可一并去重)

### P1 进度总览

| 项 | 状态 |
|---|---|
| P1-1 LLMClient 统一抽象 | ✅ |
| P1-2 Task 注册抽象 | ✅ |
| P1-3 Prompt 版本化 | ⬜ |
| P1-4 bill-analyzer 并入 llm 层 | ⬜ |
| P1-5 Repository / 状态层 | ⬜ |
| P1-6 Dexie 迁移框架 | ✅ |
| P1-7 测试补齐(单测 + E2E) | ✅ |
| P1-8 结构化输出 | ⬜ |
| P1-9 加密审计 | ⬜ |

---

## 首页聊天记账(ChatGPT 式)✅

> 用户需求:首页改成 ChatGPT 式与 AI 助手聊天记账。决策:记账+查询+修改(全功能)、对话持久化、卡片+确认。方案见 `docs/PLAN-chat-homepage.md`。

- **结果**:首页从「单行输入 + 解析卡片」改为 ChatGPT 式对话;AI 助手支持 record/query/modify/delete 四意图;对话持久化;真实 DeepSeek 端到端验证通过
- **分支**:`feat/chat-homepage`(基于 `p1-2-task-registry`,复用 P1-2 runTask)
- **改了什么**:
  - DB:`ChatMessage`/`ChatCard`/`ChatIntent` 类型 + Dexie v11 `chatMessages` 表(仅加表,无数据变动)
  - LLM:`chatPrompt.ts`(system prompt 全意图 + 上下文注入:近 20 笔 + 本月/上月/今日/分类汇总)+ `runChat`(复用 P1-2 `runTask`,`json_object`,maxTok 2000)
  - 编排:`useChat` hook(消息收发、意图执行、卡片确认/取消、LLM 不可用回退本地 NLP `parseInput`)
  - UI:`ChatMessageList`/`ChatInput`/`TransactionCard` 组件;`HomePage` 重写为聊天布局(头部摘要 + 消息流 + 输入框);删 `QuickInput`/`ParsePreview`/`useNLPInput`(被取代)
  - **确认制**:record/modify/delete 都走卡片 + 确认(不自动入库),误判可取消
  - **上下文注入**:每次发消息拉最新数据,LLM 据此答查询、解析「刚才那笔」(选 txId,本地校验存在)
  - 修复:chatTask maxTokens 800->2000(推理模型 reasoning 占预算致 JSON 截断 -> parse 失败);prompt 要求 reply 征询语气非空;UI 不渲染空内容气泡
  - 单测 +14(`chatPrompt.test.ts`);lint 0 / 单测 87 / 构建通过
- **端到端验证**(真实 DeepSeek + deepseek-v4-flash):
  - 记账:「打车15」-> 回复「记一笔打车支出 ¥15?」+ 卡片 -> 确认 -> 入库,本月 +¥15
  - 修改:「把刚才那笔改成50」-> ¥35→¥50 卡片 -> 确认 -> 本月更新
  - 查询:「本月花了多少」->「本月共支出¥50.00」(从注入上下文作答)
  - 删除:「删掉刚才那笔」-> 删除卡片 -> 确认 -> 本月归零
  - 统计实时更新;刷新对话历史保留(IndexedDB 持久化)
