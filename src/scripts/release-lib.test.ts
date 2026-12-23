import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  computePackageJsonSync,
  computeVersionSync,
  extractReleaseNotes,
  hasRemoteTag,
  isSemver,
  nextVersion,
  replaceOrThrow,
  verifyPublishedVersions,
  type VersionTextFiles,
} from '../../scripts/release-lib.mjs'

describe('nextVersion：版本只能前进', () => {
  it('patch / minor / major 按 SemVer 递增并进位归零', () => {
    expect(nextVersion('1.13.0', 'patch')).toBe('1.13.1')
    expect(nextVersion('1.13.9', 'minor')).toBe('1.14.0')
    expect(nextVersion('1.9.9', 'major')).toBe('2.0.0')
    expect(nextVersion('0.0.0', 'patch')).toBe('0.0.1')
  })

  it('显式 <x.y.z> 允许跳号（如 1.13.0 → 2.0.0）', () => {
    expect(nextVersion('1.13.0', '2.0.0')).toBe('2.0.0')
    expect(nextVersion('1.13.0', '1.13.1')).toBe('1.13.1')
  })

  it('拒绝相等或更低的显式版本（防版本回退）', () => {
    expect(() => nextVersion('1.13.0', '1.13.0')).toThrow('必须高于当前版本')
    expect(() => nextVersion('1.13.0', '1.12.9')).toThrow('必须高于当前版本')
    expect(() => nextVersion('2.0.0', '1.99.99')).toThrow('必须高于当前版本')
    // 数值比较而非字符串比较：1.10.0 > 1.9.0
    expect(() => nextVersion('1.10.0', '1.9.0')).toThrow('必须高于当前版本')
  })

  it('拒绝非法版本参数与非法当前版本', () => {
    for (const bad of ['', 'v1.2.3', '1.2', '1.2.3.4', '1.2.x', 'latest', ' 1.2.3']) {
      expect(() => nextVersion('1.13.0', bad)).toThrow('无法识别的版本参数')
    }
    expect(() => nextVersion('v1.13.0', 'patch')).toThrow('当前版本号不是 SemVer')
    expect(() => nextVersion('1.13', 'patch')).toThrow('当前版本号不是 SemVer')
  })

  it('拒绝前导零（1.14.01 / 01.2.3 / 1.2.03），与 Cargo / npm 口径一致', () => {
    for (const bad of ['1.14.01', '01.2.3', '1.2.03', '00.0.0']) {
      expect(() => nextVersion('1.13.0', bad)).toThrow('无法识别的版本参数')
    }
    expect(() => nextVersion('1.13.01', 'patch')).toThrow('当前版本号不是 SemVer')
  })
})

describe('compareVersions / isSemver', () => {
  it('按数值逐段比较', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('1.2.3', '2.0.0')).toBeLessThan(0)
    expect(compareVersions('0.0.10', '0.0.9')).toBeGreaterThan(0)
  })

  it('非 SemVer 抛错', () => {
    expect(() => compareVersions('1.2', '1.2.3')).toThrow('无法比较非 SemVer 版本')
    expect(isSemver('1.2.3')).toBe(true)
    expect(isSemver('1.2')).toBe(false)
    expect(isSemver(123)).toBe(false)
  })
})

describe('extractReleaseNotes', () => {
  const changelog = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '- 未发布内容',
    '',
    '## [1.13.1] - 2026-12-20',
    '',
    '### Fixed',
    '',
    '- 修复 A',
    '- 修复 B',
    '',
    '## [1.13.0] - 2026-12-13（候选）',
    '',
    '### Added',
    '',
    '- 新功能 C',
    '',
  ].join('\n')

  it('提取目标版本段正文（到下一个版本段为止），不含标题行', () => {
    expect(extractReleaseNotes(changelog, '1.13.1', '2026-12-23')).toBe('### Fixed\n\n- 修复 A\n- 修复 B')
    expect(extractReleaseNotes(changelog, '1.13.0', '2026-12-23')).toBe('### Added\n\n- 新功能 C')
  })

  it('缺少版本段时抛错并给出模板（含今天日期）', () => {
    expect(() => extractReleaseNotes(changelog, '1.14.0', '2026-12-23'))
      .toThrow('CHANGELOG.md 缺少 [1.14.0] 版本段')
    expect(() => extractReleaseNotes(changelog, '1.14.0', '2026-12-23'))
      .toThrow('## [1.14.0] - 2026-12-23')
  })

  it('版本段必须位于行首且带日期，避免把 [1.13.1] 误匹配到 [1.13.10]', () => {
    const tricky = '## [1.13.10] - 2026-12-21\n\n- 内容\n'
    expect(() => extractReleaseNotes(tricky, '1.13.1', '2026-12-23')).toThrow('缺少 [1.13.1] 版本段')
    expect(() => extractReleaseNotes('见 ## [1.13.1] - 2026-12-20\n\n- 内容', '1.13.1', '2026-12-23'))
      .toThrow('缺少 [1.13.1] 版本段')
    expect(() => extractReleaseNotes('## [1.13.1]\n\n- 内容', '1.13.1', '2026-12-23'))
      .toThrow('缺少 [1.13.1] 版本段')
  })

  it('版本段为空时抛错', () => {
    const empty = '## [1.13.1] - 2026-12-20\n\n## [1.13.0] - 2026-12-13\n\n- 内容\n'
    expect(() => extractReleaseNotes(empty, '1.13.1', '2026-12-23')).toThrow('段为空')
    const onlySpaces = '## [1.13.1] - 2026-12-20\n   \n'
    expect(() => extractReleaseNotes(onlySpaces, '1.13.1', '2026-12-23')).toThrow('段为空')
  })

  it('CRLF 换行的 CHANGELOG 同样可解析', () => {
    const crlf = '## [1.13.1] - 2026-12-20\r\n\r\n- 内容\r\n'
    expect(extractReleaseNotes(crlf, '1.13.1', '2026-12-23')).toBe('- 内容')
  })
})

describe('hasRemoteTag', () => {
  it('识别附注 tag（含 ^{} 行）与轻量 tag', () => {
    const annotated = [
      '1111111111111111111111111111111111111111\trefs/tags/v1.13.0',
      '2222222222222222222222222222222222222222\trefs/tags/v1.13.0^{}',
    ].join('\n')
    expect(hasRemoteTag(annotated, '1.13.0')).toBe(true)
    expect(hasRemoteTag('1111111111111111111111111111111111111111\trefs/tags/v1.13.0', '1.13.0')).toBe(true)
    expect(hasRemoteTag(annotated, '1.13.1')).toBe(false)
  })

  it('不把前缀相同的 tag 误判为目标 tag', () => {
    const out = '1111111111111111111111111111111111111111\trefs/tags/v1.13.10\n'
    expect(hasRemoteTag(out, '1.13.1')).toBe(false)
    expect(hasRemoteTag(out, '1.13.10')).toBe(true)
  })

  it('空输出（远端无 tag）返回 false，兼容 CRLF', () => {
    expect(hasRemoteTag('', '1.13.0')).toBe(false)
    expect(hasRemoteTag('111\trefs/tags/v1.13.0\r\n', '1.13.0')).toBe(true)
  })
})

describe('replaceOrThrow', () => {
  it('匹配成功返回替换后的内容，失败抛错', () => {
    expect(replaceOrThrow('a.ts', "APP_VERSION = '1.0.0'", /(APP_VERSION = ')\d+\.\d+\.\d+(')/, '$12.0.0$2', 'APP_VERSION'))
      .toBe("APP_VERSION = '2.0.0'")
    expect(() => replaceOrThrow('a.ts', 'const x = 1', /APP_VERSION = '(\d+)/, 'x', 'APP_VERSION'))
      .toThrow('a.ts 未找到 APP_VERSION')
  })

  it('目标值与当前值相同时不视为失败（幂等）', () => {
    expect(replaceOrThrow('a.ts', "APP_VERSION = '1.0.0'", /(APP_VERSION = ')\d+\.\d+\.\d+(')/, '$11.0.0$2', 'APP_VERSION'))
      .toBe("APP_VERSION = '1.0.0'")
  })
})

describe('computeVersionSync / computePackageJsonSync', () => {
  const files: VersionTextFiles = {
    constants: "export const APP_VERSION = '1.13.0'\n",
    tauriConf: '{\n  "productName": "MoneyNote",\n  "version": "1.13.0",\n  "identifier": "com.moneynote.app"\n}\n',
    cargoToml: '[package]\nname = "moneynote"\nversion = "1.13.0"\nedition = "2021"\n',
    cargoLock: '[[package]]\nname = "moneynote"\nversion = "1.13.0"\ndependencies = []\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n',
  }

  it('四处文本版本号同步到目标版本，其余内容不变', () => {
    const out = computeVersionSync(files, '1.14.0')
    expect(out.constants).toBe("export const APP_VERSION = '1.14.0'\n")
    expect(out.tauriConf).toBe('{\n  "productName": "MoneyNote",\n  "version": "1.14.0",\n  "identifier": "com.moneynote.app"\n}\n')
    expect(out.cargoToml).toBe('[package]\nname = "moneynote"\nversion = "1.14.0"\nedition = "2021"\n')
    expect(out.cargoLock).toBe('[[package]]\nname = "moneynote"\nversion = "1.14.0"\ndependencies = []\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n')
    // 纯函数：不修改入参
    expect(files.constants).toBe("export const APP_VERSION = '1.13.0'\n")
  })

  it('任何一处格式不符都在写盘前抛错', () => {
    expect(() => computeVersionSync({ ...files, constants: 'export const APP_VERSION = "1.13.0"\n' }, '1.14.0')).toThrow('未找到 APP_VERSION')
    expect(() => computeVersionSync({ ...files, tauriConf: '{\n  "version": "1.13"\n}' }, '1.14.0')).toThrow('未找到 version 字段')
    expect(() => computeVersionSync({ ...files, cargoToml: 'name = "other"\nversion = "1.13.0"' }, '1.14.0')).toThrow('Cargo.toml')
    expect(() => computeVersionSync({ ...files, cargoLock: 'name = "moneynote"\nversion = "1.13.0"' }, '1.14.0')).toThrow('Cargo.lock')
  })

  it('只改行首声明行，注释里出现的同名片段保持原样', () => {
    const commented: VersionTextFiles = {
      constants: "// 上一版 APP_VERSION = '1.0.0'（历史记录）\nexport const APP_VERSION = '1.13.0'\n",
      tauriConf: '{\n  "//": "version 字段不要手改",\n  "version": "1.13.0"\n}\n',
      cargoToml: '# version = "0.9.0" 是旧版本\n[package]\nname = "moneynote"\nversion = "1.13.0"\n',
      cargoLock: '[[package]]\nname = "other"\nversion = "0.0.1"\n\n[[package]]\nname = "moneynote"\nversion = "1.13.0"\n',
    }
    const out = computeVersionSync(commented, '1.14.0')
    expect(out.constants).toBe("// 上一版 APP_VERSION = '1.0.0'（历史记录）\nexport const APP_VERSION = '1.14.0'\n")
    expect(out.tauriConf).toBe('{\n  "//": "version 字段不要手改",\n  "version": "1.14.0"\n}\n')
    expect(out.cargoToml).toBe('# version = "0.9.0" 是旧版本\n[package]\nname = "moneynote"\nversion = "1.14.0"\n')
    // Cargo.lock 只改 moneynote 那一段
    expect(out.cargoLock).toBe('[[package]]\nname = "other"\nversion = "0.0.1"\n\n[[package]]\nname = "moneynote"\nversion = "1.14.0"\n')
  })

  it('package.json / package-lock.json：顶层与 packages[""] 版本同步，保持 2 空格缩进与末尾换行', () => {
    const pkg = { name: 'moneynote', version: '1.13.0', private: true, scripts: { test: 'vitest run' } }
    const lock = {
      name: 'moneynote',
      version: '1.13.0',
      lockfileVersion: 3,
      packages: {
        '': { name: 'moneynote', version: '1.13.0', dependencies: { dexie: '^4.4.7' } },
        'node_modules/dexie': { version: '4.4.7' },
      },
    }
    const out = computePackageJsonSync(pkg, lock, '1.14.0')
    expect(out.packageJson).toBe(`${JSON.stringify({ ...pkg, version: '1.14.0' }, null, 2)}\n`)
    const parsedLock = JSON.parse(out.packageLock)
    expect(parsedLock.version).toBe('1.14.0')
    expect(parsedLock.packages[''].version).toBe('1.14.0')
    expect(parsedLock.packages[''].dependencies).toEqual({ dexie: '^4.4.7' })
    expect(parsedLock.packages['node_modules/dexie']).toEqual({ version: '4.4.7' })
    expect(out.packageLock.endsWith('}\n')).toBe(true)
    // 纯函数：不修改入参
    expect(pkg.version).toBe('1.13.0')
    expect(lock.version).toBe('1.13.0')
    expect(lock.packages[''].version).toBe('1.13.0')
  })

  it('lock 缺少 packages[""] 时抛错', () => {
    expect(() => computePackageJsonSync({ version: '1.0.0' }, { version: '1.0.0' }, '1.0.1')).toThrow('packages[""]')
    expect(() => computePackageJsonSync({ version: '1.0.0' }, { version: '1.0.0', packages: {} }, '1.0.1')).toThrow('packages[""]')
  })
})

describe('verifyPublishedVersions（--publish 模式）', () => {
  const good = () => ({
    lock: { version: '1.13.0', packages: { '': { version: '1.13.0' } } },
    constants: "export const APP_VERSION = '1.13.0'\n",
    tauriConf: '{\n  "version": "1.13.0"\n}\n',
    cargoToml: '[package]\nname = "moneynote"\nversion = "1.13.0"\n',
    cargoLock: '[[package]]\nname = "moneynote"\nversion = "1.13.0"\n',
  })

  it('全部一致时通过', () => {
    expect(() => verifyPublishedVersions(good(), '1.13.0')).not.toThrow()
  })

  it('任一处不一致都抛错', () => {
    expect(() => verifyPublishedVersions({ ...good(), lock: { version: '1.12.0', packages: { '': { version: '1.13.0' } } } }, '1.13.0'))
      .toThrow('package-lock.json 版本不一致')
    expect(() => verifyPublishedVersions({ ...good(), lock: { version: '1.13.0', packages: { '': { version: '1.12.0' } } } }, '1.13.0'))
      .toThrow('package-lock.json 版本不一致')
    expect(() => verifyPublishedVersions({ ...good(), cargoToml: 'name = "moneynote"\nversion = "1.12.0"\n' }, '1.13.0'))
      .toThrow('src-tauri/Cargo.toml 版本不一致')
    expect(() => verifyPublishedVersions({ ...good(), cargoLock: 'name = "moneynote"\nversion = "1.12.0"\n' }, '1.13.0'))
      .toThrow('src-tauri/Cargo.lock 版本不一致')
    expect(() => verifyPublishedVersions({ ...good(), constants: "export const APP_VERSION = '1.12.0'\n" }, '1.13.0'))
      .toThrow('APP_VERSION 与 package.json（1.13.0）不一致')
    expect(() => verifyPublishedVersions({ ...good(), tauriConf: '{\n  "version": "1.12.0"\n}\n' }, '1.13.0'))
      .toThrow('tauri.conf.json 的 version 与 package.json（1.13.0）不一致')
  })

  it('不把 APP_VERSION = 1.13.00 误判为匹配 1.13.0（需带结束引号）', () => {
    expect(() => verifyPublishedVersions({ ...good(), constants: "export const APP_VERSION = '1.13.00'\n" }, '1.13.0'))
      .toThrow('APP_VERSION')
    expect(() => verifyPublishedVersions({ ...good(), tauriConf: '{\n  "version": "1.13.00"\n}\n' }, '1.13.0'))
      .toThrow('tauri.conf.json')
  })

  it('只认行首声明行：注释里写着目标版本、真实声明仍是旧版本时抛错', () => {
    // 典型误判场景：CHANGELOG 的待发布说明或上一版回执注释里出现目标版本号
    expect(() => verifyPublishedVersions(
      { ...good(), constants: "// 目标: APP_VERSION = '1.13.0'\nexport const APP_VERSION = '1.12.0'\n" },
      '1.13.0',
    )).toThrow('APP_VERSION')
    expect(() => verifyPublishedVersions(
      { ...good(), tauriConf: '{\n  "//": "version": "1.13.0",\n  "version": "1.12.0"\n}\n' },
      '1.13.0',
    )).toThrow('tauri.conf.json')
    expect(() => verifyPublishedVersions(
      { ...good(), cargoToml: '[[package]]\nname = "other"\nversion = "1.13.0"\n\n[package]\nname = "moneynote"\nversion = "1.12.0"\n' },
      '1.13.0',
    )).toThrow('src-tauri/Cargo.toml 版本不一致')
  })
})
