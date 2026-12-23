# AGENTS.md — moneynote

本地优先的个人记账 PWA（自然语言记账 / AI 工作台 / 账单导入 / 模糊去重）。

## 技术栈

React 19 · Vite 8 · TypeScript · Tailwind v4 · Dexie (IndexedDB) · recharts · framer-motion · vite-plugin-pwa · Tauri 2（桌面端） · vitest · Playwright

## 常用命令

```bash
npm run dev          # 开发服务器
npm run build        # tsc -b && vite build（typecheck + 构建）
npm run lint         # ESLint
npm test             # vitest 单测（使用 fake-indexeddb）
npm run test:e2e     # build + Playwright E2E（会 mock LLM）
npm run test:e2e:ui  # Playwright UI 模式
npm run desktop:build   # Tauri 桌面端打包（.app + dmg，需 Rust 工具链）
npm run desktop:install # 把构建好的 MoneyNote.app 安装到 /Applications
```

提交前必须保证 `npm run lint` + `npm test` + `npm run build` + `npm run test:e2e` 通过（CI `quality` + `e2e` 双 job：node 24 + npm ci + `npm audit --omit=dev --audit-level=high` + lint + test + build + Playwright chromium，mock LLM 无 secret）。

## Git 工作流

- `main` 为稳定入口，**受保护，禁止直接 push**。
- 所有代码变更走「分支 + PR」：`git checkout -b <scope/描述>` → 开发 → 提交 → `gh pr create --base main --head <分支>` → 等 CI `quality` 通过 → squash 合并。
- 合并后删除本地与远端分支，保持远端干净。
- 版本 SemVer，同步更新 `CHANGELOG.md` 与 GitHub Release；发布分两步（`main` 受保护，不直接 push）：
  1. 在最新 `main` 上 `node scripts/release.mjs <patch|minor|major|<x.y.z>>`：全部校验（必须在 `main`、工作树干净、本地 `main` 与 `origin/main` 一致、版本只能前进且无前导零、CHANGELOG 段存在、本地与远端 tag / bump 分支防重）通过后同步 6 处版本号 → 建 `chore/release-v<版本>` 分支 → commit + push + `gh pr create`；
  2. PR 等 CI 通过并 squash 合并后，在最新 `main` 上 `node scripts/release.mjs --publish`：同样校验分支与远端同步、版本已同步、tag 不存在 → 打 tag + push + `gh release create`。
  两步都支持 `--dry-run`（只做只读校验并打印将执行的命令）；也可手动，未来方向见 `docs/ROADMAP.md`。
- 文档类变更（README/docs）也走 PR，与代码同规则。

## 测试约定

- 单测：`src/**/*.test.ts(x)`，vitest + fake-indexeddb + Testing Library；DB 契约、解析器、去重、备份、发布脚本（纯逻辑 + 编排层）均有覆盖（538 个用例，以 `npm test` 实际运行数为准；`npx vitest list` 不展开 `it.each` 参数化用例，行数会偏少）。
- E2E：`e2e/specs/*.spec.ts`，Playwright + mock LLM 拦截，不消耗真实 API；CI `e2e` job 自动运行，失败上传 `playwright-report/`。
- 新增功能必须带测试（DB 层契约单测 + 关键路径 E2E）。

## 目录要点

- `src/db/` Dexie schema v16（20 张表），升级自动迁移；「清除所有数据」范围见 `src/db/repos/maintenance.ts` 的 `CLEARED_TABLES`
- `src/nlp/` 本地解析管线（amountExtractor / dateParser / noteCleaner / categoryMatcher）
- `src/bill-analyzer/` 模板自适应解析
- `src/llm/` LLM 客户端（API Key AES-GCM 本地加密，请求脱敏）
- `src-tauri/` Tauri 2 桌面壳（关窗即退出 + 单实例；`tauri.conf.json` 的 `version` 需与 package.json 同步）
- `docs/specs/` 设计文档与实现计划

## Hard rules（真实失败教训）

1. **Never leave a failing test in the working tree.** A failing test = task not done. Fix or revert before moving on.
2. **Update plan checkboxes as you go.** Tick `- [ ]` boxes in `docs/superpowers/plans/*.md` in the same commit you complete the step.
3. **Commit only intended files.** Check `git status` before every commit; never commit secrets or local DB dumps.
4. **Push discipline:** after a merge, verify `git status` shows no unpushed commits (main has silently drifted before).
5. **Timezones:** date parsing/formatting goes through dayjs; tests must not assume a fixed TZ offset.

## In-flight work（as of 2026-08-07）

- 双本地副本已整合：本仓库为 GitHub 同步源，统一走 `05-项目代码/记账类/MoneyNote/` 主副本工作。
- P1-7（测试 + E2E）计划文档：`docs/superpowers/plans/2026-08-05-tests-e2e.md`，状态以 ROADMAP 勾选为准。
- AGENTS.md 由双副本内容合并而成（工作流规则 + 中文规范）。
