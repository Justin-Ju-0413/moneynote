// scripts/release.mjs 的类型声明（供 TS 单测导入）

export interface ReleaseOptions {
  root?: string
  argv?: string[]
  exec?: (cmd: string) => string
  log?: (message: string) => void
}

export function runRelease(options?: ReleaseOptions): void
