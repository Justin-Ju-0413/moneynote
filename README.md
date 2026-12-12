<a name="-moneynote--ai-智能记账"></a>

# MoneyNote · 本地优先的个人记账应用

中文 · [English](README.en.md)

把支付宝或微信账单导入自己的账本，到「明细」核对疑似重复的流水，再看这个月的钱花去了哪里。记账、导入、预算和统计都可以在浏览器本地完成，无需注册或配置 API Key。

<a name="-快速开始"></a>
<a name="no-api-key-demo--无-key-演示"></a>

## 快速开始

用仓库自带的三笔虚构流水体验导入。准备好 Git 和 npm，以下步骤已在 Node.js 24 上验证。

```bash
git clone https://github.com/Justin-Ju-0413/moneynote.git
cd moneynote
npm ci
npm run dev -- --host 127.0.0.1
```

1. 打开终端显示的本机地址，进入 **设置 → 数据 → 导入账单**，选择刚克隆的仓库里的 [public/sample-data.csv](public/sample-data.csv)。
2. 首次导入会出现「确认列映射」。预览里应有早餐支出 18.50 元、地铁支出 6.00 元、兼职收入 500.00 元。点击 **下一步：核对账单**，检查收支汇总后选 **确认入账**。空账本会显示 **新增 3 笔，跳过重复 0 笔**。
3. 在「明细」核对这三笔 2026 年 7 月的记录。再导入一次同一文件，应显示 **新增 0 笔，跳过重复 3 笔**。要核对月度统计，切换到 2026 年 7 月，三笔样例合计支出 24.50 元、收入 500.00 元。

<a name="-screenshots--演示"></a>
<a name="-统计--预算"></a>

![月度统计界面，顶部显示支出、收入和结余，下方按分类和日期展示支出](docs/screenshots/stats.png)

*统计页的另一组演示数据（2026 年 8 月）。两笔支出共 85 元，分类图显示交通 50 元、餐饮 35 元。*

<a name="-功能特性"></a>
<a name="-对话记账"></a>
<a name="-ai-工作台"></a>
<a name="-模糊去重"></a>

## 记账、导入与审核

在设置的数据页选择 CSV、XLSX、PNG、JPEG 或 PDF。首次本地 OCR 需要加载中英文识别资源。打开原页可重试或补录；处理待核对行后，确认入账并展开逐行回执。

- **记一笔。** 在「记账」输入“打车 15 元”，检查确认卡上的金额和分类，确认后才写入。未启用在线 AI 时，应用用本地规则解析简单记账。启用后，对话还可以查询、修改或删除记录，修改和删除须确认。[对话实现](src/hooks/useChat.ts)
- **核对重复流水。** 支持支付宝 CSV、微信支付和平安银行 XLSX。导入时，日期、金额、收支方向和备注相同的记录会被自动跳过。对相似流水，可在「明细 → 查重审核」逐对选择「保留A删B」「保留B删A」或「忽略」。[导入逻辑](src/db/index.ts) · [查重审核](src/pages/HistoryPage.tsx)
- **看账本。** 「统计」汇总收支和分类趋势，「预算」追踪预算使用情况。「AI」工作台可以做审计、分类、查重和月度摘要，无 Key 时使用本地规则。分类和合并建议由你选择应用或忽略。[工作台](src/pages/AIWorkspacePage.tsx)

<a name="-数据安全--隐私"></a>
<a name="-数据层"></a>
<a name="limitations--限制"></a>
<a name="-常见问题"></a>

## 数据存在哪里，哪些内容会发给模型

交易、预算和对话历史存放在当前浏览器或桌面容器的 IndexedDB，两者使用独立账本。「设置 → 数据」提供 CSV、JSON 导出和本地备份恢复。清除站点数据会影响本地账本和快照，请将需要保留的导出文件另存。[数据结构](src/db/schema.ts) · [安全说明](SECURITY.md)

在线 AI 默认关闭。在「设置 → AI 智能」启用并配置服务商、端点、模型和 Key 后，使用相应功能会向所选服务商发送请求。API Key 用 AES-GCM 加密保存在本机，不同操作会发送不同内容。

| 操作 | 服务商可收到的内容 |
|---|---|
| 在线聊天 | 最近最多 10 条对话消息、收支和分类汇总，以及最近最多 20 笔交易的日期、金额、分类、原始备注等字段。聊天会直接发送这些文本。[对话载荷](src/llm/chatPrompt.ts) |
| 审计与批量分类 | 审计会发送选中范围内交易的编号、日期、时间、金额、收支类型、分类和备注。开启隐私模式时，审计备注和批量分类文本会按规则遮盖手机号、长号码、邮箱及带称谓的姓名。[任务实现](src/llm/service.ts) · [遮盖规则](src/llm/redact.ts) |
| 账单导入 | 表格列映射和分类在本机完成。图片或 PDF 在本机识别。选中原图或页面并点击显示服务商与模型名称的发送按钮，才会发送选中的图像。 |

<a name="-pwa"></a>
<a name="-桌面应用taurimacos"></a>
<a name="-技术栈"></a>
<a name="verification--验证"></a>
<a name="-贡献"></a>

## 运行与开发

网页版使用 React、TypeScript、Vite 和 Dexie，生产构建支持安装为 PWA。macOS 桌面版用 Tauri 2，配置 Rust 和 macOS 构建工具后，可运行 `npm run desktop:dev` 开发，`npm run desktop:build` 生成应用及磁盘映像。[项目脚本](package.json) · [桌面配置](src-tauri/tauri.conf.json)

```bash
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

单测使用模拟 IndexedDB，浏览器测试模拟模型响应。贡献变更请通过 PR，并附上复现步骤或验证结果。[CI 工作流](.github/workflows/ci.yml) · [贡献约定](AGENTS.md)

<a name="current-status--当前状态"></a>
<a name="roadmap--路线图"></a>
<a name="-changelog"></a>
<a name="-license"></a>

## 版本与许可

本次核对的发布版本为 **v1.7.0**。最新版本见发布页，后续计划见路线图。[v1.7.0 发布](https://github.com/Justin-Ju-0413/moneynote/releases/tag/v1.7.0) · [最新发布](https://github.com/Justin-Ju-0413/moneynote/releases/latest) · [变更日志](CHANGELOG.md) · [路线图](docs/ROADMAP.md) · [MIT 许可证](LICENSE)
