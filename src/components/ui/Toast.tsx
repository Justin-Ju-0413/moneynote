import { useState, useCallback } from 'react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/ui/toast-context'
import type { Toast, ToastAction } from '@/components/ui/toast-context'

let toastId = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success', action?: ToastAction) => {
    const id = ++toastId
    setToasts((prev) => [...prev, { id, message, type, action }])
    // 带操作按钮的 toast 停留更久，给用户撤销时间
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, action ? 5000 : 2500)
  }, [])

  const dismiss = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id))

  const colors = {
    success: 'bg-primary-600 text-on-primary',
    error: 'bg-danger text-bg',
    info: 'bg-code-bg text-code-text',
  }

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed top-[max(4.25rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 w-max max-w-[90vw] z-[100] flex flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`${colors[toast.type]} motion-safe:animate-fade-in rounded-button shadow-elevated px-5 py-2.5 text-xs font-medium flex items-center gap-3`}
          >
            <span>{toast.message}</span>
            {toast.action && (
              <button
                className="pointer-events-auto underline underline-offset-2 font-bold hover:opacity-80"
                onClick={() => {
                  toast.action?.onClick()
                  dismiss(toast.id)
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
