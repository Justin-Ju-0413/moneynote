import { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import type { ChatMessage } from '@/db/types'
import { useChatStreamText } from '@/hooks/useChat'
import { TransactionCard } from './TransactionCard'

interface Props {
  messages: ChatMessage[]
  sending: boolean
  onConfirm: (id: number) => void
  onCancel: (id: number) => void
  aiEnabled: boolean
}

export function ChatMessageList({ messages, sending, onConfirm, onCancel, aiEnabled }: Props) {
  const endRef = useRef<HTMLDivElement>(null)
  // AI 回复流式预览(useChat 模块级订阅源);有增量时打字机气泡顶替「思考中…」
  const streamingText = useChatStreamText()
  // Dexie 可能先发布正式回复，随后发送状态才复位。只在用户消息仍等待回复时显示预览。
  const awaitingReply = sending && messages.at(-1)?.role === 'user'

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending, streamingText])

  if (messages.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6">
        <div className="w-14 h-14 rounded-card bg-primary-50 flex items-center justify-center text-primary-400 mb-4">
          <Sparkles size={26} strokeWidth={1.75} />
        </div>
        <p className="text-sm text-text-secondary mb-2">你好，我是记账助手</p>
        <p className="text-xs text-text-muted leading-relaxed max-w-xs">
          {aiEnabled
            ? '直接说就行，比如「午餐35」「本月花了多少」「把刚才那笔改成20」。'
            : '试试输入「午餐 35」或「地铁 6」，核对后再入账。也可以点下方加号，直接选分类和金额。'}
        </p>
      </div>
    )
  }

  return (
    <div className="py-4 space-y-3">
      {messages.map((m) =>
        m.id === undefined ? null : (
          <MessageBubble key={m.id} message={m} onConfirm={onConfirm} onCancel={onCancel} />
        ),
      )}
      {awaitingReply &&
        (streamingText ? (
          <div className="flex justify-start">
            <div className="w-full max-w-[90%] px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words bg-primary-50/70 border border-primary-200/40 text-text rounded-2xl rounded-bl-md">
              {streamingText}
              <span
                aria-hidden="true"
                className="inline-block w-1.5 h-3.5 ml-0.5 align-text-bottom bg-primary-500/70 rounded-sm animate-pulse"
              />
            </div>
          </div>
        ) : (
          <div className="flex justify-start">
            <div className="rounded-full bg-primary-50/70 border border-primary-200/40 px-4 py-2 text-xs text-text-muted">
              <span className="inline-block w-1.5 h-1.5 bg-primary-500 rounded-full mr-1.5 animate-pulse" />
              思考中…
            </div>
          </div>
        ))}
      <div ref={endRef} />
    </div>
  )
}

function MessageBubble({
  message,
  onConfirm,
  onCancel,
}: {
  message: ChatMessage
  onConfirm: (id: number) => void
  onCancel: (id: number) => void
}) {
  const isUser = message.role === 'user'
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={isUser ? 'max-w-[85%]' : 'w-full max-w-[90%]'}>
        {message.content && (
          <motion.div
            className={`px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${
              isUser
                ? 'bg-primary-600 text-on-primary rounded-2xl rounded-br-md'
                : 'bg-primary-50/70 border border-primary-200/40 text-text rounded-2xl rounded-bl-md'
            }`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.15 }}
          >
            {message.content}
          </motion.div>
        )}
        {message.card && (
          <TransactionCard
            card={message.card}
            onConfirm={() => onConfirm(message.id!)}
            onCancel={() => onCancel(message.id!)}
          />
        )}
      </div>
    </div>
  )
}
