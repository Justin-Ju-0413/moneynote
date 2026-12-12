# MoneyNote · A local-first personal finance app

[中文](README.md) · English

Import a statement from Alipay or WeChat Pay, review potential duplicates and see where your money went each month. Recording transactions, importing bills, setting budgets and viewing statistics work in your browser without an account or API key. The current interface uses Chinese labels.

## Quick start

Try the three fictional transactions bundled with the repository. Have Git and npm ready. These steps were tested with Node.js 24.

```bash
git clone https://github.com/Justin-Ju-0413/moneynote.git
cd moneynote
npm ci
npm run dev -- --host 127.0.0.1
```

1. Open the local address printed in your terminal. Choose **Overview (总览) → Import bill (导入账单)** and select [public/sample-data.csv](public/sample-data.csv) from your checkout.
2. On the first import, **Confirm column mapping (确认列映射)** shows a breakfast expense of ¥18.50, a subway expense of ¥6.00 and freelance income of ¥500.00. Choose **Review bill (下一步：核对账单)**, then **Confirm entries (确认入账)**. An empty ledger shows **3 added (新增), 0 duplicates skipped (跳过重复)**.
3. Open **History (明细)** to check the three July 2026 entries. Import the same file again to see **0 added, 3 duplicates skipped**. To check the monthly totals, select July 2026 in **Stats (统计)**. The sample contains ¥24.50 in expenses and ¥500.00 in income.

![Monthly overview with spending, budget, review queue and recent entries](docs/screenshots/overview.png)

[Mobile overview](docs/screenshots/mobile-overview.png) · [Reconciliation](docs/screenshots/reconciliation.png) · [Refund matching](docs/screenshots/refund-match.png) · [Monthly reports](docs/screenshots/month-close.png)

Screenshots use a separate fictional ledger to illustrate a month and a later correction.

## Everyday use

- **Quick entry.** Choose 记一笔 on the overview or in the bottom navigation, select the amount, direction, category and date, and confirm. Chat and recent transactions share the overview. Use the eye icon to hide amounts. Repeat (再记) fills a new form with today's date. The new entry stays independent of any original import batch.
- **Search.** In History, search any part of a note or category name. Numeric queries with or without ¥ match exact amounts. A search for 12 matches ¥12.00 only. Combine direction, category, dates and amount range. The totals include all matching entries, even across pages.
- **Review the month.** Budget shows the available daily amount including today. Enter zero to disable a budget. Open 本月报告 on the home screen or 查看月报 in the monthly Stats view. The comparison uses recorded spending for the selected month and the full previous month. Only the current month shows the current budget. Select a category to inspect entries. The local TXT export contains totals and category names and excludes individual notes.

## Record, import and review

Use HTTPS or localhost so Web Crypto can verify file and transaction contents. Under **Settings → Data**, select a CSV, XLSX, PNG, JPEG or PDF. The first local OCR run loads Chinese and English recognition assets.

- **Pause a review.** Only exceptions appear by default. Filter them, adjust categories or show all rows. Wait for “Saved on this device” (已保存至本机) or choose “Continue later” (稍后继续). Reopen a draft under 导入草稿 or select the same file again. Discarding a draft requires confirmation.
- **Check an original page.** Drafts retain editable fields, notes and decisions. They exclude original files, page images, full OCR text and permission to send pages online. Reselect a matching original to view images. Each online request requires a fresh selection and confirmation.
- **Check or undo a batch.** Open 导入历史 → 查看回执 to filter outcomes and inspect a linked transaction. Preview the counts and totals before confirming 撤销这批导入. Only unchanged entries added by that batch are removed. Edits are preserved and deleted entries stay deleted. Entries recorded before v1.11 have no batch receipts.

- **Record an expense.** In **Overview (总览)**, type `打车 15 元` (“taxi, ¥15”). Check the amount and category on the confirmation card, then confirm to save. Simple entries use local parsing when online AI is off. Online chat also supports queries, edits and deletions. Edits and deletions require confirmation. [Chat implementation](src/hooks/useChat.ts)
- **Review duplicates.** A reimport can skip a matching transaction from the same spreadsheet at the same source row. Other candidates require a decision. Open 核对 to compare entries, preview a merge, or keep both.
- **Link refunds.** Select a purchase under 退款匹配. Multiple partial refunds are supported up to the purchase amount. A linked refund reduces spending in the original category on the date it arrives. Both cash flows are retained.
- **Close a month.** Resolve or dismiss outstanding items under 核对, then choose 月结 to save a report. After an edit, compare changes and save a new version. Closed months retain their budget limits and previous reports remain available.
- **Read the ledger.** **Stats (统计)** shows income, expenses and category trends. **Budget (预算)** tracks budget usage. The **AI** workspace offers audits, categorization, duplicate suggestions and monthly summaries. It uses local rules without a key. You choose whether to apply or ignore category and merge suggestions. [AI workspace](src/pages/AIWorkspacePage.tsx)

## Storage and optional AI requests

Transactions, budgets and chat history live in the current browser or desktop container’s IndexedDB. The web and desktop apps have separate ledgers. **CSV and transaction JSON exports contain ledger entries only.** For recovery, create and export a snapshot under **Settings → Data → Data backup (数据备份)**. Snapshots include batch receipts, refund links, review decisions and monthly reports. Drafts stay on the current device and require a new review after a restore. Clearing site data affects the ledger, drafts and snapshots. Save a separate copy of your backup. [Data model](src/db/schema.ts) · [Security policy](SECURITY.md)

Online AI is off by default. In **Settings → AI (设置 → AI 与隐私)**, enabling the switch and saving or testing the configuration activates the provider. Changing endpoints clears the key field. Turning the switch off persists immediately and requests cancellation of active calls. Credentials remain encrypted on the device. Data already received by a provider cannot be recalled.

- **Output formats.** Batch classification and audit start with strict JSON Schema by default. An explicit format rejection allows a retry with a JSON object and then without a format parameter. You can select the starting mode. Automatic detection lasts 30 minutes in the current page for each endpoint and model. Authentication errors, rate limits and timeouts do not trigger format retries.
- **Review.** The workspace identifies local and model suggestions and reuses results for up to seven days. Duplicate suggestions stay out of the queue. Check which entries will be kept or removed before confirming a merge. Rerun the analysis if the transactions changed or an older suggestion lacks verification data.
- **Learning.** Opt in for individual rows during import review. Only newly committed entries teach a rule. Search or remove rules under Settings → AI and privacy → Learning rules (学习规则). Income and expense rules are separate. Undoing a batch does not remove separately requested rules.

| Action | What the provider can receive |
|---|---|
| Online chat | Up to 10 recent chat messages, spending and category totals, and up to 20 recent transactions with fields including dates, amounts, categories and notes. With privacy mode on, messages and notes pass through the masking rules. [Chat payload](src/llm/chatPrompt.ts) |
| Audits and batch categorization | An audit sends transaction IDs, dates, times, amounts, income/expense types, categories and notes for the selected scope. With privacy mode on, matching phone numbers, long numeric identifiers, email addresses and names with titles are masked in audit notes and batch categorization text. [Task implementation](src/llm/service.ts) · [Masking rules](src/llm/redact.ts) |
| Bill import | Spreadsheets are mapped and classified locally. PNG, JPEG and PDF files use on-device recognition. Only the selected page images are sent when you explicitly confirm the displayed model endpoint. |

## Run and develop

The web app uses React, TypeScript, Vite and Dexie. A production build can be installed as a PWA. The Tauri 2 desktop app targets macOS. With Rust and the macOS build tools installed, use `npm run desktop:dev` for development or `npm run desktop:build` to build the app and disk image. [Project scripts](package.json) · [Desktop configuration](src-tauri/tauri.conf.json)

```bash
npm run lint
npm test
npm run test:coverage
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit tests use a simulated IndexedDB. Browser tests mock model responses. Submit contributions through a PR with reproduction steps or verification results. [CI workflow](.github/workflows/ci.yml) · [Contribution guidelines](AGENTS.md)

## Releases and license

The development tree contains the **v1.13.0 candidate**. GitHub Releases lists published versions. [v1.7.0 release](https://github.com/Justin-Ju-0413/moneynote/releases/tag/v1.7.0) · [Latest release](https://github.com/Justin-Ju-0413/moneynote/releases/latest) · [Changelog](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [MIT license](LICENSE)
