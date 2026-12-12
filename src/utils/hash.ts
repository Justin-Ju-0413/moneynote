// 轻量字符串哈希（djb2 变体），用于生成审计缓存键
export function hashKey(input: string): string {
  let h = 5381
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h) ^ input.charCodeAt(i)
  }
  return (h >>> 0).toString(36)
}

/** Stable signatures for local cache and review identities, without storing the input text. */
export async function contentKey(value: unknown): Promise<string> {
  const text = JSON.stringify(value)
  const data = new TextEncoder().encode(text)
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}
