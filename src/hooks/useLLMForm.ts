import { useState, useMemo } from 'react'
import { useLLMSettings } from './useLLMSettings'
import { LLM_PRESETS } from '@/llm/types'
import { normalizeEndpoint } from '@/llm/client'
import type { LLMConfig } from '@/llm/types'

export interface LLMFormState {
  enabled: boolean
  endpoint: string
  model: string
  apiKey: string
  outputMode: NonNullable<LLMConfig['outputMode']>
}

/**
 * 设置页 LLM 表单的状态与动作。
 * 配置保存或测试时才启用，停用时立即保存。
 * 同一设备的其他窗口停用 AI 后同步关闭表单。
 */
export function useLLMForm() {
  const { config, isLoading, saveConfig, testConnection } = useLLMSettings()
  const [form, setForm] = useState<LLMFormState>({ enabled: false, endpoint: '', model: '', apiKey: '', outputMode: 'auto' })
  const [savedEnabled, setSavedEnabled] = useState<boolean | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [testSuccess, setTestSuccess] = useState(false)

  if (config && config.enabled !== savedEnabled) {
    setForm({ enabled: config.enabled, endpoint: config.endpoint, model: config.model, apiKey: config.apiKey, outputMode: config.outputMode ?? 'auto' })
    setSavedEnabled(config.enabled)
  }

  const patchForm = (patch: Partial<LLMFormState>) => setForm(f => {
    // Never copy a saved credential to another endpoint when switching providers.
    const changed = patch.endpoint !== undefined && normalizeEndpoint(patch.endpoint) !== normalizeEndpoint(f.endpoint)
    return { ...f, ...(changed ? { apiKey: '' } : {}), ...patch }
  })

  // 当前选中的服务商与其可用模型
  const currentPreset = useMemo(
    () => LLM_PRESETS.find((p) => p.endpoint === form.endpoint && p.endpoint) || null,
    [form.endpoint],
  )
  const availableModels = currentPreset?.models || []
  const isCustomModel = availableModels.length > 0 && !availableModels.includes(form.model)

  const selectPreset = (presetName: string) => {
    const preset = LLM_PRESETS.find((p) => p.name === presetName)
    if (preset) {
      patchForm({
        endpoint: preset.endpoint,
        model: preset.models.length > 0 ? preset.models[0] : form.model,
      })
    }
  }

  const toggle = async () => {
    if (isLoading || isSaving || isTesting) return
    if (!form.enabled) {
      patchForm({ enabled: true })
      return
    }
    setIsSaving(true)
    try {
      await saveConfig({ enabled: false })
      patchForm({ enabled: false })
    } finally {
      setIsSaving(false)
    }
  }

  const save = async () => {
    setIsSaving(true)
    try {
      await saveConfig(form)
      return true
    } catch {
      return false
    }
    finally {
      setIsSaving(false)
    }
  }

  const test = async (): Promise<{ success: boolean; message: string } | null> => {
    setIsTesting(true)
    setTestSuccess(false)
    try {
      const saved = await saveConfig(form)
      const result = await testConnection(saved)
      if (result.success) {
        setTestSuccess(true)
        setTimeout(() => setTestSuccess(false), 2000)
      }
      return result
    } catch {
      return null
    }
    finally {
      setIsTesting(false)
    }
  }

  // 仅使用已启用且保存的端点和密钥。编辑中的表单不会改变原页的接收方。
  const draftLLMConfig: LLMConfig | undefined =
    config?.enabled && form.enabled && config.endpoint && config.apiKey && config.model
      ? { ...config, maxTokens: 512, temperature: 0.1, timeout: 15000 }
      : undefined

  return {
    form,
    patchForm,
    toggle,
    isLoading,
    isSaving,
    isTesting,
    testSuccess,
    currentPreset,
    availableModels,
    isCustomModel,
    selectPreset,
    save,
    test,
    draftLLMConfig,
  }
}

export type LLMForm = ReturnType<typeof useLLMForm>
