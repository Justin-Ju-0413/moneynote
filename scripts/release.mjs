#!/usr/bin/env node
/**
 * 发布自动化脚本（ROADMAP A4）：
 *   node scripts/release.mjs [patch|minor|major|<x.y.z>] [--dry-run]   # 阶段一：bump + 开 PR
 *   node scripts/release.mjs --publish [--dry-run]                      # 阶段二：合并后打 tag + gh release
 *
 * main 受分支保护（required checks），任何提交都不能直接 push，因此发布拆成两步：
 *
 * 阶段一（bump 分支 + PR）：
 *   1. 校验：位于 main（游离 HEAD 不算）、工作树干净、本地 main 与 origin/main 一致、
 *      目标版本严格高于当前版本（SemVer 不允许前导零）、CHANGELOG 段存在、
 *      tag（本地 + 远端）与 bump 分支（本地 + 远端）均不存在 —— 全部通过后才写盘
 *   2. 同步版本号 6 处：package.json / package-lock.json / constants.ts / tauri.conf.json / Cargo.toml / Cargo.lock
 *   3. 新建分支 chore/release-v<target> → commit → push → gh pr create
 *   4. PR 合并进 main 后，再执行阶段二
 *
 * 阶段二（--publish，在最新 main 上执行）：
 *   1. 校验：位于 main、工作树干净、本地 main 与 origin/main 一致、5 处版本号已等于 package.json 版本、
 *      CHANGELOG 段存在、tag（本地 + 远端）不存在
 *   2. tag -a → push tag → gh release create（notes 取自 CHANGELOG）
 *
 * 前置：gh CLI 已认证（gh auth status）；CHANGELOG 版本段已写好；可访问 origin。
 * 干跑：--dry-run 执行全部只读校验（含 git fetch origin main 与 ls-remote）并打印将执行的写操作，不做任何变更。
 */
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  computePackageJsonSync,
  computeVersionSync,
  extractReleaseNotes,
  hasRemoteTag,
  nextVersion,
  verifyPublishedVersions,
} from './release-lib.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 执行发布流程。默认读取 process.argv、在仓库根目录真实执行 git/gh 命令；
 * 单测可注入 root / argv / exec / log 以便验证各道校验与写盘顺序。
 * @param {{ root?: string, argv?: string[], exec?: (cmd: string) => string, log?: (message: string) => void }} [options]
 */
export function runRelease({ root = ROOT, argv = process.argv.slice(2), exec, log = console.log } = {}) {
  const run0 = exec ?? ((cmd) => execSync(cmd, { cwd: root, encoding: 'utf8' }))
  const dryRun = argv.includes('--dry-run')
  const publishOnly = argv.includes('--publish')
  const arg = argv.find((a) => !a.startsWith('--'))

  /** 只读命令：无论是否 dry-run 都真实执行（校验不能因为干跑而被跳过） */
  function read(cmd) {
    return run0(cmd).trim()
  }

  /** 写操作：dry-run 时只打印 */
  function run(cmd) {
    if (dryRun) {
      log(`  ⤷ ${cmd}`)
      return ''
    }
    return run0(cmd).trim()
  }

  function readText(rel) {
    return readFileSync(join(root, rel), 'utf8')
  }

  function readJSON(rel) {
    return JSON.parse(readText(rel))
  }

  // ── 1. 前置校验：分支 + 工作树 + 与 origin/main 同步 ──

  const branch = read('git branch --show-current')
  if (branch !== 'main') {
    // 游离 HEAD 时 git branch --show-current 输出为空，同样拒绝（否则会从任意提交切出 bump 分支）
    throw new Error(`必须在 main 分支发布（当前: ${branch || '游离 HEAD'}）`)
  }
  const dirty = read('git status --porcelain')
  if (dirty) {
    throw new Error(`工作树不干净，请先提交或暂存:\n${dirty}`)
  }
  try {
    read('git fetch origin main')
  } catch (err) {
    throw new Error(`无法同步远端 origin/main（git fetch origin main 失败），请检查网络后重试:\n${err.message}`)
  }
  const [ahead, behind] = read('git rev-list --count --left-right main...origin/main').split(/\s+/).map(Number)
  if (ahead || behind) {
    // 本地 main 过期时，--publish 会在旧提交上打 tag、全流程会基于旧版本号计算目标版本
    throw new Error(
      `本地 main 与 origin/main 不一致（领先 ${ahead} 个提交、落后 ${behind} 个提交），请先同步：git pull --ff-only origin main`,
    )
  }

  // ── 2. 版本：全流程计算新版本（不得回退）；--publish 直接用当前版本 ──

  const pkg = readJSON('package.json')
  const lock = readJSON('package-lock.json')
  const current = pkg.version
  const target = publishOnly ? current : nextVersion(current, arg ?? 'patch')
  log(
    publishOnly
      ? `发布当前版本 v${target}（--publish：bump 已通过 PR 合入 main）${dryRun ? '（dry-run）' : ''}`
      : `发布 v${current} → v${target}${dryRun ? '（dry-run）' : ''}`,
  )

  const constantsPath = join(root, 'src/utils/constants.ts')
  const tauriConfPath = join(root, 'src-tauri/tauri.conf.json')
  const cargoTomlPath = join(root, 'src-tauri/Cargo.toml')
  const cargoLockPath = join(root, 'src-tauri/Cargo.lock')

  // ── 3. 版本号：全流程先算出全部新内容（任何一处格式不符都在写盘前抛错）；--publish 校验已同步 ──

  let synced = null
  if (!publishOnly) {
    const versionFiles = computeVersionSync(
      {
        constants: readText('src/utils/constants.ts'),
        tauriConf: readText('src-tauri/tauri.conf.json'),
        cargoToml: readText('src-tauri/Cargo.toml'),
        cargoLock: readText('src-tauri/Cargo.lock'),
      },
      target,
    )
    const pkgFiles = computePackageJsonSync(pkg, lock, target)
    synced = { ...versionFiles, ...pkgFiles }
  } else {
    verifyPublishedVersions(
      {
        lock,
        constants: readText('src/utils/constants.ts'),
        tauriConf: readText('src-tauri/tauri.conf.json'),
        cargoToml: readText('src-tauri/Cargo.toml'),
        cargoLock: readText('src-tauri/Cargo.lock'),
      },
      target,
    )
  }

  // ── 4. CHANGELOG 校验（版本段必须已存在且非空），提取 release notes ──

  const today = new Date().toISOString().slice(0, 10)
  const notes = extractReleaseNotes(readText('CHANGELOG.md'), target, today)

  // ── 5. 防重：tag（本地 + 远端）已存在则中止（tag --list / refs/... 均为精确匹配，不受同名后缀分支干扰）──

  const localTag = read(`git tag --list "v${target}"`)
  if (localTag) {
    throw new Error(`tag v${target} 已存在（本地，指向 ${read(`git rev-parse --short refs/tags/v${target}`)}），如需重发请先删除本地与远端 tag`)
  }
  const remoteTag = read(`git ls-remote --tags origin refs/tags/v${target}`)
  if (hasRemoteTag(remoteTag, target)) {
    throw new Error(`tag v${target} 已存在于远端 origin，如需重发请先在 GitHub 删除该 tag 与对应 release`)
  }

  // 全流程：bump 分支已存在则中止（避免覆盖/追加到旧发布分支）
  const bumpBranch = `chore/release-v${target}`
  if (!publishOnly) {
    if (read(`git branch --list "${bumpBranch}"`)) {
      throw new Error(`本地已存在分支 ${bumpBranch}，请先删除或处理后再发布`)
    }
    if (read(`git ls-remote --heads origin refs/heads/${bumpBranch}`)) {
      throw new Error(`远端已存在分支 ${bumpBranch}，请先删除或处理后再发布`)
    }
  }

  // ── 6. 写盘（全部校验已通过）──

  if (!publishOnly) {
    if (!dryRun) {
      writeFileSync(join(root, 'package.json'), synced.packageJson)
      writeFileSync(join(root, 'package-lock.json'), synced.packageLock)
      writeFileSync(constantsPath, synced.constants)
      writeFileSync(tauriConfPath, synced.tauriConf)
      writeFileSync(cargoTomlPath, synced.cargoToml)
      writeFileSync(cargoLockPath, synced.cargoLock)
      log('✓ 已同步版本号 6 处：package.json / package-lock.json / constants.ts / tauri.conf.json / Cargo.toml / Cargo.lock')
    }

    // ── 7. 阶段一：bump 分支 → commit → push → 开 PR（不直接 push main）──

    const prBodyFile = dryRun ? '<pr-body.md>' : join(mkdtempSync(join(tmpdir(), 'moneynote-release-')), 'pr-body.md')
    if (!dryRun) {
      writeFileSync(
        prBodyFile,
        `版本号同步到 v${target}（${current} → ${target}）。\n\n` +
        `合并本 PR 后，在最新 main 上执行：\n\n\`\`\`bash\nnode scripts/release.mjs --publish\n\`\`\`\n\n` +
        `### Release notes（来自 CHANGELOG）\n\n${notes}\n`,
      )
    }
    run(`git switch -c ${bumpBranch}`)
    run('git add package.json package-lock.json src/utils/constants.ts src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock')
    run(`git commit -m "chore: version bump ${current}→${target}"`)
    run(`git push -u origin ${bumpBranch}`)
    run(`gh pr create --base main --head ${bumpBranch} --title "chore: release v${target}" --body-file "${prBodyFile}"`)

    if (dryRun) {
      log('\n（dry-run）校验通过，未做任何写入；以上为将执行的命令。')
    } else {
      log(
        `\n✅ 已创建 bump PR（${bumpBranch}）。等 CI 通过并 squash 合并后，在最新 main 上执行:\n` +
        `   node scripts/release.mjs --publish\n` +
        `   以打 tag v${target} 并创建 GitHub Release。`,
      )
    }
  } else {
    // ── 阶段二：tag → push tag → gh release ──

    run(`git tag -a v${target} -m "v${target}"`)
    run(`git push origin v${target}`)

    // notes 写入临时文件（避免引号/换行转义问题）
    const notesFile = dryRun ? '<notes.md>' : join(mkdtempSync(join(tmpdir(), 'moneynote-release-')), 'notes.md')
    if (!dryRun) {
      writeFileSync(notesFile, notes)
    }
    run(`gh release create v${target} --title "v${target}" --notes-file "${notesFile}"`)

    if (dryRun) {
      log('\n（dry-run）校验通过，未做任何写入；以上为将执行的命令。')
    } else {
      log(`\n✅ 发布完成: https://github.com/Justin-Ju-0413/moneynote/releases/tag/v${target}`)
    }
  }
}

// 仅作为脚本直接执行时运行；被单测 import 时不触发
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    runRelease()
  } catch (err) {
    console.error(`\n❌ ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
