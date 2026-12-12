import { useState, useRef, useEffect } from 'react'
import { MessageSquareText, Send } from 'lucide-react'

interface Props {
  onSend: (text: string) => void
  sending?: boolean
  onHistory?: () => void
}

export function ChatInput({ onSend, sending, onHistory }: Props) {
  const [value, setValue] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)

  // 自适应高度，封顶 120px
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }, [value])

  const submit = () => {
    const text = value.trim()
    if (!text || sending) return
    onSend(text)
    setValue('')
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="composer">
      <button aria-label="打开助手" onClick={onHistory} className="flex size-9 shrink-0 items-center justify-center text-accent"><MessageSquareText size={20}/></button>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        aria-label="和助手聊聊" placeholder="记一笔，或问问本月花了多少"
        rows={1}
        className="min-w-0 flex-1 text-sm outline-none placeholder:text-text-placeholder bg-transparent text-text resize-none py-2 max-h-[120px]"
      />
      <button onClick={onHistory} className="hidden sm:block border-l border-primary-200 pl-4 text-accent text-sm shrink-0">历史对话</button>
      <button
        onClick={submit}
        disabled={!value.trim() || sending}
        aria-label="发送"
        className="w-9 sm:w-11 h-9 rounded-lg flex items-center justify-center bg-primary-600 text-on-primary hover:bg-primary-700 active:bg-primary-800 disabled:opacity-40 transition-colors shrink-0"
      >
        <Send size={18} strokeWidth={2.25} />
      </button>
    </div>
  )
}
