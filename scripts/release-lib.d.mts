// scripts/release-lib.mjs 的类型声明（供 TS 单测导入）

export function isSemver(value: unknown): boolean
export function compareVersions(a: string, b: string): number
export function nextVersion(current: string, bump: string): string
export function extractReleaseNotes(changelog: string, target: string, today: string): string
export function hasRemoteTag(lsRemoteOutput: string, target: string): boolean
export function replaceOrThrow(
  path: string,
  content: string,
  pattern: RegExp,
  replacement: string,
  what: string,
): string

export interface VersionTextFiles {
  constants: string
  tauriConf: string
  cargoToml: string
  cargoLock: string
}

export function computeVersionSync(
  files: VersionTextFiles,
  target: string,
): { constants: string; tauriConf: string; cargoToml: string; cargoLock: string }

export interface LockJson {
  version?: string
  packages?: Record<string, { version?: string } & Record<string, unknown>>
  [key: string]: unknown
}

export function computePackageJsonSync(
  pkg: Record<string, unknown>,
  lock: LockJson,
  target: string,
): { packageJson: string; packageLock: string }

export function verifyPublishedVersions(
  files: {
    lock: LockJson
    constants: string
    tauriConf: string
    cargoToml: string
    cargoLock: string
  },
  target: string,
): void
