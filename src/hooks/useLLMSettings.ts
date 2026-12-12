import { useState, useEffect, useCallback } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import { encryptApiKey, decryptApiKey } from '@/llm/crypto'
import { testLLMConnection } from '@/llm/service'
import { cancelActiveLLMRequests } from '@/llm/client'
import * as log from '@/utils/log'
import type { LLMConfig } from '@/llm/types'

export function useLLMSettings() {
  const settings = useLiveQuery(() => db.settings.toArray())
  const [config, setConfig] = useState<LLMConfig | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  // 从 IndexedDB 读取并解密
  useEffect(() => {
    if (!settings) return
    const map = new Map(settings.map(s => [s.key, s.value]))
    let stale = false

    const loadConfig = async () => {
      const enabled = map.get('llm.enabled') === true
      const endpoint = (map.get('llm.endpoint') as string) || ''
      const encryptedKey = (map.get('llm.apiKey') as string) || ''
      const model = (map.get('llm.model') as string) || ''
      const maxTokens = (map.get('llm.maxTokens') as number) || 300
      const temperature = (map.get('llm.temperature') as number) ?? 0.1
      const timeout = (map.get('llm.timeout') as number) || 8000
      const privacyMode = map.get('llm.privacyMode') !== false // 默认 true
      const rawSize = map.get('llm.batchSize')
      const batchSize = typeof rawSize === 'number' && Number.isSafeInteger(rawSize) && rawSize > 0 ? Math.min(120, rawSize) : 30
      const mode = map.get('llm.outputMode')
      const outputMode = mode === 'json_object' || mode === 'text' ? mode : 'auto'
      if (!enabled) cancelActiveLLMRequests()

      // C5：解密失败显式化——捕获抛错（非法密文/盐丢失），apiKey 置空并告警，
      // 不卡 loading（原 decrypt 静默返回 '' 会让用户无感知丢失 Key）
      let apiKey = ''
      if (encryptedKey) {
        try {
          apiKey = await decryptApiKey(encryptedKey)
        } catch (err) {
          log.warn('API Key 解密失败,请重新输入', err)
        }
      }

      if (stale) return
      setConfig({ enabled, endpoint, apiKey, model, maxTokens, temperature, timeout, privacyMode, batchSize, outputMode })
      setIsLoading(false)
    }

    void loadConfig()
    return () => { stale = true }
  }, [settings])

  // 保存配置
  const saveConfig = useCallback(async (updates: Partial<LLMConfig>) => {
    const current = config || {
      enabled: false, endpoint: '', apiKey: '', model: '',
      maxTokens: 300, temperature: 0.1, timeout: 8000,
      privacyMode: true, batchSize: 30,
    }

    const newConfig = { ...current, ...updates }

    // Encrypt before opening the transaction. Readers see a complete configuration.
    const fields = { ...updates }
    if (updates.apiKey !== undefined) fields.apiKey = await encryptApiKey(updates.apiKey)
    if (updates.enabled === false) cancelActiveLLMRequests()
    const rows = Object.entries(fields).flatMap(([key, value]) =>
      value === undefined ? [] : [{ key: 'llm.' + key, value }])
    await db.settings.bulkPut(rows)
    setConfig(newConfig)
    return newConfig
  }, [config])

  // 测试连接
  const testConnection = useCallback(async (target = config): Promise<{ success: boolean; message: string }> => {
    if (!target) return { success: false, message: '配置未加载' }
    return testLLMConnection(target)
  }, [config])

  // 清除配置
  const clearConfig = useCallback(async () => {
    await saveConfig({ enabled: false, apiKey: '', endpoint: '', model: '', outputMode: 'auto' })
  }, [saveConfig])

  // Revoke permission immediately when another tab disables AI, before key decryption finishes.
  const enabled = settings?.some(row => row.key === 'llm.enabled' && row.value === true)
  const active = config?.enabled && !enabled ? { ...config, enabled: false } : config
  return { config: active, isLoading, saveConfig, testConnection, clearConfig }
}
