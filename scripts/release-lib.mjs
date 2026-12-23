// 发布脚本的纯逻辑（无 IO / 无副作用），供 scripts/release.mjs 与单测共用。

// 严格 SemVer：禁止前导零（如 1.14.01），与 Cargo / Tauri / npm 的解析口径一致
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function isSemver(value) {
  return typeof value === 'string' && SEMVER.test(value)
}

/** 比较两个 SemVer 版本：a > b 返回正数，a < b 返回负数，相等返回 0 */
export function compareVersions(a, b) {
  if (!isSemver(a) || !isSemver(b)) throw new Error(`无法比较非 SemVer 版本: ${a} / ${b}`)
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

/**
 * 计算目标版本：patch | minor | major | <x.y.z>
 * 显式版本号必须严格高于当前版本（防止误输入旧版本导致版本回退）。
 */
export function nextVersion(current, bump) {
  if (!isSemver(current)) throw new Error(`当前版本号不是 SemVer: ${current}`)
  const [major, minor, patch] = current.split('.').map(Number)
  let target
  switch (bump) {
    case 'patch': target = `${major}.${minor}.${patch + 1}`; break
    case 'minor': target = `${major}.${minor + 1}.0`; break
    case 'major': target = `${major + 1}.0.0`; break
    default:
      if (!isSemver(bump)) {
        throw new Error(`无法识别的版本参数: ${bump}（支持 patch | minor | major | <x.y.z>）`)
      }
      target = bump
  }
  if (compareVersions(target, current) <= 0) {
    throw new Error(`目标版本 v${target} 必须高于当前版本 v${current}`)
  }
  return target
}

/** CHANGELOG 版本段校验 + 提取 release notes（到下一个版本段为止） */
export function extractReleaseNotes(changelog, target, today) {
  if (!new RegExp(`^## \\[${escapeRegExp(target)}\\] - \\d{4}-\\d{2}-\\d{2}`, 'm').test(changelog)) {
    throw new Error(
      `CHANGELOG.md 缺少 [${target}] 版本段，请先按 Keep a Changelog 格式补充:\n` +
      `## [${target}] - ${today}\n\n### Added / Changed / Fixed ...`,
    )
  }
  // 注意：带 m 标志时 `$` 匹配行尾而非文末，这里用 `(?![\s\S])` 表示「到下一个版本段或文末」
  const notes = (changelog.match(
    new RegExp(`^## \\[${escapeRegExp(target)}\\] - [^\\r\\n]+\\r?\\n([\\s\\S]*?)(?=\\r?\\n## \\[|(?![\\s\\S]))`, 'm'),
  )?.[1] ?? '').trim()
  if (!notes) throw new Error(`CHANGELOG [${target}] 段为空，无法生成 release notes`)
  return notes
}

/** 解析 `git ls-remote --tags` 输出：目标 tag 已存在于远端时返回 true（含轻量/附注 tag） */
export function hasRemoteTag(lsRemoteOutput, target) {
  const ref = `refs/tags/v${target}`
  return lsRemoteOutput
    .split(/\r?\n/)
    .some((line) => {
      const name = line.split('\t')[1]
      return name === ref || name === `${ref}^{}`
    })
}

/** 替换失败（未匹配）时抛错，避免静默漏改（内容已等于目标值时为无害的空操作） */
export function replaceOrThrow(path, content, pattern, replacement, what) {
  if (!pattern.test(content)) throw new Error(`${path} 未找到 ${what}，请检查格式`)
  return content.replace(pattern, replacement)
}

/**
 * 全流程模式下 5 个版本文件的新内容（纯计算，不写盘）。
 * 先算出全部内容，任何一处格式不符都会在写盘前抛错。
 */
export function computeVersionSync(files, target) {
  // 所有模式都锚定到行首的声明行，避免改写注释里出现的同名片段
  return {
    constants: replaceOrThrow(
      'src/utils/constants.ts', files.constants,
      /^(export const APP_VERSION = ')\d+\.\d+\.\d+(')/m, `$1${target}$2`, 'APP_VERSION',
    ),
    tauriConf: replaceOrThrow(
      'src-tauri/tauri.conf.json', files.tauriConf,
      /^(  "version": ")\d+\.\d+\.\d+(")/m, `$1${target}$2`, 'version 字段',
    ),
    cargoToml: replaceOrThrow(
      'src-tauri/Cargo.toml', files.cargoToml,
      /^(name = "moneynote"\r?\nversion = ")\d+\.\d+\.\d+(")/m, `$1${target}$2`, 'Cargo.toml moneynote version',
    ),
    cargoLock: replaceOrThrow(
      'src-tauri/Cargo.lock', files.cargoLock,
      /^(\[\[package\]\]\r?\nname = "moneynote"\r?\nversion = ")\d+\.\d+\.\d+(")/m, `$1${target}$2`, 'Cargo.lock moneynote version',
    ),
  }
}

/**
 * 全流程模式：package.json / package-lock.json 的新内容（纯计算，不修改入参）。
 * 保持原文件格式：2 空格缩进 + 末尾换行（与仓库内 JSON 文件一致）。
 */
export function computePackageJsonSync(pkg, lock, target) {
  if (!lock.packages || typeof lock.packages[''] !== 'object' || lock.packages[''] === null) {
    throw new Error('package-lock.json 缺少 packages[""] 字段，请检查格式')
  }
  const nextPkg = { ...pkg, version: target }
  const nextLock = {
    ...lock,
    version: target,
    packages: { ...lock.packages, '': { ...lock.packages[''], version: target } },
  }
  return {
    packageJson: `${JSON.stringify(nextPkg, null, 2)}\n`,
    packageLock: `${JSON.stringify(nextLock, null, 2)}\n`,
  }
}

/** --publish 模式：校验各文件版本号已与 target 一致（假定 bump 已通过 PR 合入 main） */
export function verifyPublishedVersions({ lock, constants, tauriConf, cargoToml, cargoLock }, target) {
  if (lock.version !== target || lock.packages?.['']?.version !== target) {
    throw new Error('package-lock.json 版本不一致')
  }
  // 与 computeVersionSync 同口径：只认行首的声明行，注释里出现的同名片段不算数
  const cargoVersion = (content) => content.match(/^name = "moneynote"\r?\nversion = "([^"]+)"/m)?.[1]
  if (cargoVersion(cargoToml) !== target) throw new Error('src-tauri/Cargo.toml 版本不一致')
  if (cargoVersion(cargoLock) !== target) throw new Error('src-tauri/Cargo.lock 版本不一致')
  if (!new RegExp(`^export const APP_VERSION = '${escapeRegExp(target)}'`, 'm').test(constants)) {
    throw new Error(`src/utils/constants.ts 的 APP_VERSION 与 package.json（${target}）不一致，请先合入 bump 提交`)
  }
  if (!new RegExp(`^  "version": "${escapeRegExp(target)}"`, 'm').test(tauriConf)) {
    throw new Error(`src-tauri/tauri.conf.json 的 version 与 package.json（${target}）不一致，请先合入 bump 提交`)
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
