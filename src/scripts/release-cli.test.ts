/// <reference types="node" />
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runRelease } from '../../scripts/release.mjs'

// 发布脚本的编排层测试：注入 exec 假实现，验证各道校验、写盘顺序与命令内容。
// release-lib.test.ts 覆盖纯函数；这里覆盖「什么时候读、什么时候写、写去哪里」。

const temps: string[] = []

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const CHANGELOG = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '## [1.14.0] - 2026-12-23',
  '',
  '### Added',
  '',
  '- 新功能 D',
  '',
  '## [1.13.1] - 2026-12-20',
  '',
  '### Fixed',
  '',
  '- 修复 A',
  '',
  '## [1.13.0] - 2026-12-13',
  '',
  '### Added',
  '',
  '- 新功能 C',
  '',
].join('\n')

const VERSION_FILES = [
  'package.json',
  'package-lock.json',
  'src/utils/constants.ts',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
]

function makeRepo({ version = '1.13.0', changelog = CHANGELOG } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'moneynote-release-cli-'))
  temps.push(root)
  mkdirSync(join(root, 'src/utils'), { recursive: true })
  mkdirSync(join(root, 'src-tauri'), { recursive: true })
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'moneynote', version, private: true }, null, 2)}\n`)
  writeFileSync(
    join(root, 'package-lock.json'),
    `${JSON.stringify({ name: 'moneynote', version, lockfileVersion: 3, packages: { '': { name: 'moneynote', version } } }, null, 2)}\n`,
  )
  writeFileSync(join(root, 'CHANGELOG.md'), changelog)
  writeFileSync(join(root, 'src/utils/constants.ts'), `export const APP_VERSION = '${version}'\n`)
  writeFileSync(join(root, 'src-tauri/tauri.conf.json'), `{\n  "productName": "MoneyNote",\n  "version": "${version}"\n}\n`)
  writeFileSync(join(root, 'src-tauri/Cargo.toml'), `[package]\nname = "moneynote"\nversion = "${version}"\nedition = "2021"\n`)
  writeFileSync(join(root, 'src-tauri/Cargo.lock'), `[[package]]\nname = "moneynote"\nversion = "${version}"\ndependencies = []\n`)
  return root
}

function snapshotFiles(root: string): Record<string, string> {
  return Object.fromEntries(VERSION_FILES.map((f) => [f, readFileSync(join(root, f), 'utf8')]))
}

interface ExecOptions {
  branch?: string
  dirty?: string
  aheadBehind?: string
  fetchError?: string
  localTag?: string
  remoteTags?: string
  localBumpBranch?: string
  remoteBumpBranch?: string
}

function fakeGit(root: string, opts: ExecOptions = {}) {
  const executed: string[] = []
  const snapshot: Record<string, string> = {}
  const exec = (cmd: string): string => {
    if (cmd === 'git branch --show-current') return opts.branch ?? 'main'
    if (cmd === 'git status --porcelain') return opts.dirty ?? ''
    if (cmd === 'git fetch origin main') {
      if (opts.fetchError) throw new Error(opts.fetchError)
      return ''
    }
    if (cmd === 'git rev-list --count --left-right main...origin/main') return opts.aheadBehind ?? '0\t0'
    if (cmd.startsWith('git tag --list ')) return opts.localTag ?? ''
    if (cmd.startsWith('git rev-parse --short ')) return 'abc1234'
    if (cmd.startsWith('git ls-remote --tags origin ')) return opts.remoteTags ?? ''
    if (cmd.startsWith('git branch --list ')) return opts.localBumpBranch ?? ''
    if (cmd.startsWith('git ls-remote --heads origin ')) return opts.remoteBumpBranch ?? ''
    if (cmd.startsWith('git switch -c ')) {
      // 记录切分支那一刻的版本文件内容，用来证明「先写盘、再切分支」
      snapshot.constantsAtSwitch = readFileSync(join(root, 'src/utils/constants.ts'), 'utf8')
    }
    executed.push(cmd)
    return ''
  }
  return { exec, executed, snapshot }
}

describe('release.mjs 完整流程（bump + PR）', () => {
  it('先写盘，再建分支、提交、push 分支并开 PR（绝不 push main）', () => {
    const root = makeRepo()
    const { exec, executed, snapshot } = fakeGit(root)
    const logs: string[] = []

    runRelease({ root, argv: ['1.14.0'], exec, log: (m) => logs.push(m) })

    // 写盘发生在切分支之前（否则 bump 提交会漏文件）
    expect(snapshot.constantsAtSwitch).toBe("export const APP_VERSION = '1.14.0'\n")

    expect(executed[0]).toBe('git switch -c chore/release-v1.14.0')
    expect(executed[1]).toBe(
      'git add package.json package-lock.json src/utils/constants.ts src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock',
    )
    expect(executed[2]).toBe('git commit -m "chore: version bump 1.13.0→1.14.0"')
    expect(executed[3]).toBe('git push -u origin chore/release-v1.14.0')
    expect(executed).toHaveLength(5)

    const pr = executed[4].match(
      /^gh pr create --base main --head chore\/release-v1\.14\.0 --title "chore: release v1\.14\.0" --body-file "(.+)"$/,
    )
    expect(pr).not.toBeNull()
    const body = readFileSync(pr![1], 'utf8')
    expect(body).toContain('版本号同步到 v1.14.0（1.13.0 → 1.14.0）')
    expect(body).toContain('node scripts/release.mjs --publish')
    expect(body).toContain('### Added\n\n- 新功能 D')

    // 任何写操作都不允许直接动 main
    expect(executed.some((cmd) => /^git (push|commit)[^]*\bmain\b/.test(cmd) && !cmd.includes('chore/'))).toBe(false)

    expect(logs.join('\n')).toContain('✅ 已创建 bump PR（chore/release-v1.14.0）')
  })

  it('6 处版本号全部同步，且只改声明行', () => {
    const root = makeRepo()
    const { exec } = fakeGit(root)

    runRelease({ root, argv: ['1.14.0'], exec, log: () => {} })

    const out = snapshotFiles(root)
    expect(JSON.parse(out['package.json']).version).toBe('1.14.0')
    const lock = JSON.parse(out['package-lock.json'])
    expect(lock.version).toBe('1.14.0')
    expect(lock.packages[''].version).toBe('1.14.0')
    expect(out['src/utils/constants.ts']).toBe("export const APP_VERSION = '1.14.0'\n")
    expect(out['src-tauri/tauri.conf.json']).toContain('  "version": "1.14.0"')
    expect(out['src-tauri/Cargo.toml']).toBe('[package]\nname = "moneynote"\nversion = "1.14.0"\nedition = "2021"\n')
    expect(out['src-tauri/Cargo.lock']).toBe('[[package]]\nname = "moneynote"\nversion = "1.14.0"\ndependencies = []\n')
  })

  it('版本文件格式不符时在写盘前中止，不留半成品', () => {
    const root = makeRepo()
    // tauri.conf.json 丢了 version 字段
    writeFileSync(join(root, 'src-tauri/tauri.conf.json'), '{\n  "productName": "MoneyNote"\n}\n')
    const before = snapshotFiles(root)
    const { exec, executed } = fakeGit(root)

    expect(() => runRelease({ root, argv: ['1.14.0'], exec, log: () => {} })).toThrow('未找到 version 字段')
    expect(executed).toEqual([])
    expect(snapshotFiles(root)).toEqual(before)
  })
})

describe('release.mjs --publish 流程', () => {
  it('只打 tag、push tag、创建 release，不碰版本文件与分支', () => {
    const root = makeRepo()
    const { exec, executed } = fakeGit(root)

    runRelease({ root, argv: ['--publish'], exec, log: () => {} })

    expect(executed).toHaveLength(3)
    expect(executed[0]).toBe('git tag -a v1.13.0 -m "v1.13.0"')
    expect(executed[1]).toBe('git push origin v1.13.0')
    const release = executed[2].match(/^gh release create v1\.13\.0 --title "v1\.13\.0" --notes-file "(.+)"$/)
    expect(release).not.toBeNull()
    expect(readFileSync(release![1], 'utf8')).toBe('### Added\n\n- 新功能 C')
  })

  it('版本号未全部同步（bump 未合入）时中止，不执行任何写操作', () => {
    const root = makeRepo()
    writeFileSync(join(root, 'src/utils/constants.ts'), "export const APP_VERSION = '1.12.0'\n")
    const { exec, executed } = fakeGit(root)

    expect(() => runRelease({ root, argv: ['--publish'], exec, log: () => {} }))
      .toThrow('请先合入 bump 提交')
    expect(executed).toEqual([])
  })
})

describe('release.mjs --dry-run', () => {
  it('只做只读校验：不写文件、不执行写命令，也不谎报已完成', () => {
    const root = makeRepo()
    const before = snapshotFiles(root)
    const { exec, executed } = fakeGit(root)
    const logs: string[] = []

    runRelease({ root, argv: ['1.14.0', '--dry-run'], exec, log: (m) => logs.push(m) })

    expect(executed).toEqual([])
    expect(snapshotFiles(root)).toEqual(before)
    const out = logs.join('\n')
    expect(out).toContain('（dry-run）校验通过，未做任何写入')
    expect(out).toContain('⤷ git switch -c chore/release-v1.14.0')
    expect(out).not.toContain('✅ 已创建 bump PR')
  })

  it('--publish 的 dry-run 同样不执行写命令', () => {
    const root = makeRepo()
    const { exec, executed } = fakeGit(root)
    const logs: string[] = []

    runRelease({ root, argv: ['--publish', '--dry-run'], exec, log: (m) => logs.push(m) })

    expect(executed).toEqual([])
    const out = logs.join('\n')
    expect(out).toContain('⤷ gh release create v1.13.0')
    expect(out).not.toContain('✅ 发布完成')
  })

  it('dry-run 不跳过只读校验（拼错参数照样中止）', () => {
    const root = makeRepo()
    const { exec, executed } = fakeGit(root, { dirty: ' M src/pages/SettingsPage.tsx' })

    expect(() => runRelease({ root, argv: ['1.14.0', '--dry-run'], exec, log: () => {} }))
      .toThrow('工作树不干净')
    expect(executed).toEqual([])
  })
})

describe('release.mjs 前置校验', () => {
  const guardCases: Array<{
    name: string
    opts: ExecOptions
    argv: string[]
    error: string
  }> = [
    { name: '游离 HEAD', opts: { branch: '' }, argv: ['1.14.0'], error: '游离 HEAD' },
    { name: '非 main 分支', opts: { branch: 'fix/release' }, argv: ['1.14.0'], error: '当前: fix/release' },
    { name: '工作树不干净', opts: { dirty: ' M src/a.ts' }, argv: ['1.14.0'], error: '工作树不干净' },
    { name: 'fetch 失败', opts: { fetchError: 'Could not resolve host' }, argv: ['1.14.0'], error: '无法同步远端 origin/main' },
    { name: '落后 origin/main', opts: { aheadBehind: '0\t2' }, argv: ['1.14.0'], error: '落后 2 个提交' },
    { name: '领先 origin/main', opts: { aheadBehind: '1\t0' }, argv: ['1.14.0'], error: '领先 1 个提交' },
    { name: '版本回退', opts: {}, argv: ['1.13.0'], error: '必须高于当前版本' },
    { name: '非法版本参数', opts: {}, argv: ['1.14'], error: '无法识别的版本参数' },
    { name: '缺少 CHANGELOG 版本段', opts: {}, argv: ['2.0.0'], error: '缺少 [2.0.0] 版本段' },
    { name: '本地 tag 已存在', opts: { localTag: 'refs/tags/v1.14.0' }, argv: ['1.14.0'], error: '已存在（本地' },
    { name: '远端 tag 已存在', opts: { remoteTags: 'abc1234\trefs/tags/v1.14.0' }, argv: ['1.14.0'], error: '已存在于远端 origin' },
    { name: '本地 bump 分支已存在', opts: { localBumpBranch: 'refs/heads/chore/release-v1.14.0' }, argv: ['1.14.0'], error: '本地已存在分支' },
    { name: '远端 bump 分支已存在', opts: { remoteBumpBranch: 'abc1234\trefs/heads/chore/release-v1.14.0' }, argv: ['1.14.0'], error: '远端已存在分支' },
  ]

  for (const c of guardCases) {
    it(`${c.name}：中止且不改动任何文件`, () => {
      const root = makeRepo()
      const before = snapshotFiles(root)
      const { exec, executed } = fakeGit(root, c.opts)

      expect(() => runRelease({ root, argv: c.argv, exec, log: () => {} })).toThrow(c.error)
      expect(executed).toEqual([])
      expect(snapshotFiles(root)).toEqual(before)
    })
  }

  it('校验顺序：分支 → 工作树 → 远端同步 → 版本 → CHANGELOG → tag → 分支（全部在任何写盘之前）', () => {
    const root = makeRepo()
    const { exec, executed } = fakeGit(root)
    // 本地 tag 与远端 tag 同时存在时，报本地 tag
    const { exec: exec2 } = fakeGit(root, { localTag: 'refs/tags/v1.14.0', remoteTags: 'abc\trefs/tags/v1.14.0' })

    expect(() => runRelease({ root, argv: ['2.0.0'], exec, log: () => {} }))
      .toThrow('CHANGELOG')
    expect(() => runRelease({ root, argv: ['1.14.0'], exec: exec2, log: () => {} }))
      .toThrow('已存在（本地')
    expect(executed).toEqual([])
  })
})
