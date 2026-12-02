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

1. Open the local address printed in your terminal. Choose **Settings (设置) → Data (数据) → Import bill (导入账单)** and select [public/sample-data.csv](public/sample-data.csv) from your checkout.
2. On the first import, **Confirm column mapping (确认列映射)** shows a breakfast expense of ¥18.50, a subway expense of ¥6.00 and freelance income of ¥500.00. Choose **Confirm and import (确认并导入)**. An empty ledger shows **3 added (新增), 0 duplicates skipped (跳过重复)**.
3. Open **History (明细)** to check the three July 2026 entries. Import the same file again to see **0 added, 3 duplicates skipped**. To check the monthly totals, select July 2026 in **Stats (统计)**. The sample contains ¥24.50 in expenses and ¥500.00 in income.

![Monthly statistics showing expenses, income and balance above a spending breakdown by category and date](docs/screenshots/stats.png)

*This August 2026 screenshot uses a separate example. Two expenses total ¥85, split between ¥50 for transport and ¥35 for food.*

## Record, import and review

- **Record an expense.** In **Entry (记账)**, type `打车 15 元` (“taxi, ¥15”). Check the amount and category on the confirmation card, then confirm to save. Simple entries use local parsing when online AI is off. Online chat also supports queries, edits and deletions. Edits and deletions require confirmation. [Chat implementation](src/hooks/useChat.ts)
- **Review duplicates.** Import Alipay CSV, WeChat Pay XLSX or Ping An Bank XLSX files. The importer automatically skips entries with a matching date, amount and note. For similar entries, open **History → Duplicate review (明细 → 查重审核)**. Choose to keep A and delete B (保留A删B), keep B and delete A (保留B删A), or ignore the pair (忽略). [Import logic](src/db/index.ts) · [Duplicate review](src/pages/HistoryPage.tsx)
- **Read the ledger.** **Stats (统计)** shows income, expenses and category trends. **Budget (预算)** tracks budget usage. The **AI** workspace offers audits, categorization, duplicate suggestions and monthly summaries. It uses local rules without a key. You choose whether to apply or ignore category and merge suggestions. [AI workspace](src/pages/AIWorkspacePage.tsx)

## Storage and optional AI requests

Transactions, budgets and chat history live in the current browser or desktop container’s IndexedDB. The web and desktop apps have separate ledgers. **Settings → Data** offers CSV and JSON exports and local backup and restore. Clearing site data affects the local ledger and its snapshots. Save a separate copy of exports you want to keep. [Data model](src/db/schema.ts) · [Security policy](SECURITY.md)

Online AI is off by default. Once you enable it and configure a provider, endpoint, model and key under **Settings → AI (设置 → AI 智能)**, using an online feature sends a request to that provider. MoneyNote encrypts the API key locally with AES-GCM. The content sent depends on the feature.

| Action | What the provider can receive |
|---|---|
| Online chat | Up to 10 recent chat messages, spending and category totals, and up to 20 recent transactions with fields including dates, amounts, categories and original notes. Chat sends these texts directly. [Chat payload](src/llm/chatPrompt.ts) |
| Audits and batch categorization | An audit sends transaction IDs, dates, times, amounts, income/expense types, categories and notes for the selected scope. With privacy mode on, matching phone numbers, long numeric identifiers, email addresses and names with titles are masked in audit notes and batch categorization text. [Task implementation](src/llm/service.ts) · [Masking rules](src/llm/redact.ts) |
| AI column detection for an unfamiliar bill format | If local inference cannot identify a date or amount column and online AI is available, the request can include headers, inferred column roles and up to five sample rows of cell values. [Detection flow](src/bill-analyzer/learningFlow.ts) · [Mapping payload](src/llm/mappingPrompt.ts) |

## Run and develop

The web app uses React, TypeScript, Vite and Dexie. A production build can be installed as a PWA. The Tauri 2 desktop app targets macOS. With Rust and the macOS build tools installed, use `npm run desktop:dev` for development or `npm run desktop:build` to build the app and disk image. [Project scripts](package.json) · [Desktop configuration](src-tauri/tauri.conf.json)

```bash
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit tests use a simulated IndexedDB. Browser tests mock model responses. Submit contributions through a PR with reproduction steps or verification results. [CI workflow](.github/workflows/ci.yml) · [Contribution guidelines](AGENTS.md)

## Releases and license

The release checked for this guide was **v1.7.0**. See the release page for the latest version and the roadmap for planned work. [v1.7.0 release](https://github.com/Justin-Ju-0413/moneynote/releases/tag/v1.7.0) · [Latest release](https://github.com/Justin-Ju-0413/moneynote/releases/latest) · [Changelog](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [MIT license](LICENSE)
