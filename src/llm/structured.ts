import { ALL_CATEGORIES } from './types'
import type { LLMConfig } from './types'

export interface SchemaFormat {
  type: 'json_schema'
  json_schema: { name: string; strict: true; schema: Record<string, unknown> }
}
type Field = Record<string, unknown>
function objectOf(properties: Record<string, Field>) {
  return { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) }
}
function collection(name: string, key: string, fields: Record<string, Field>): SchemaFormat {
  const schema = objectOf({ [key]: { type: 'array', items: objectOf(fields) } })
  return { type: 'json_schema', json_schema: { name, strict: true, schema } }
}

export const batchFormat = collection('moneynote_batch', 'items', {
  index: { type: 'integer' }, category: { type: 'string', enum: [...ALL_CATEGORIES] }, confidence: { type: 'number' },
})
export const auditFormat = collection('moneynote_audit', 'suggestions', {
  type: { type: 'string', enum: ['category', 'duplicate', 'anomaly', 'summary'] },
  transactionIds: { type: 'array', items: { type: 'integer' } },
  result: { type: 'string' }, confidence: { type: 'number' }, reason: { type: 'string' },
})

export type FormatMode = 'json_schema' | 'json_object' | 'text'
type Format = SchemaFormat | 'json_object' | undefined

// Remember explicit incompatibility only in memory. Never send a separate capability probe.
const incompatible = new Map<string, { mode: FormatMode; until: number }>()
const modes: FormatMode[] = ['json_schema', 'json_object', 'text']

export function formatChoices(endpoint: string, config: LLMConfig, schema: SchemaFormat) {
  const key = JSON.stringify([endpoint, config.model])
  const known = incompatible.get(key)
  const preferred = config.outputMode === 'json_object' || config.outputMode === 'text' ? config.outputMode : 'auto'
  const auto = preferred === 'auto'
  const first = auto ? (known && known.until > Date.now() ? known.mode : 'json_schema') : preferred
  const choices = modes.slice(modes.indexOf(first))
  return choices.map((mode, i) => ({
    value: (mode === 'json_schema' ? schema : mode === 'json_object' ? mode : undefined) satisfies Format,
    unsupported() {
      const next = choices[i + 1]
      if (auto && next) {
        const current = incompatible.get(key)
        if (current && current.until > Date.now() && modes.indexOf(current.mode) >= modes.indexOf(next)) return
        incompatible.set(key, { mode: next, until: Date.now() + 30 * 60_000 })
      }
    },
  }))
}

export async function rejectedFormat(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 422) return false
  try {
    const raw = await response.json()
    const err = raw?.error ?? raw
    const reason = [err?.param, err?.code, err?.message, typeof err === 'string' ? err : ''].join(' ')
    // Never retry billing, auth or model errors, malformed schemas, or generic bad requests.
    return /response[_ ]format|json[_ ]schema|json[_ ]object/i.test(reason)
      && /not supported|unsupported|does not support|unknown parameter|not permitted|not available|不支持|仅支持/i.test(reason)
      && !/invalid[_ ]json[_ ]schema|invalid schema|api[_ ]?key|quota|rate.limit/i.test(reason)
  } catch { return false }
}
