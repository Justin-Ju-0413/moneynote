import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ChatMessage } from '@/db/types'
import { ChatMessageList } from './ChatMessageList'

vi.mock('@/hooks/useChat', () => ({ useChatStreamText: () => '记一笔打车支出 ¥15?' }))

it('正式回复早于 sending 状态刷新时，流式预览立即让位且下一轮仍可预览', () => {
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  try {
    const user: ChatMessage = { id: 1, role: 'user', content: '打车15', createdAt: 1 }
    const reply: ChatMessage = { id: 2, role: 'assistant', content: '记一笔打车支出 ¥15?', createdAt: 2 }
    const view = (messages: ChatMessage[]) => (
      <ChatMessageList messages={messages} sending aiEnabled onConfirm={vi.fn()} onCancel={vi.fn()} />
    )
    const { rerender } = render(view([user]))
    const preview = screen.getByText(reply.content)
    rerender(view([user, reply]))
    expect(screen.getAllByText(reply.content)).toHaveLength(1)
    expect(preview).not.toBeInTheDocument()
    rerender(view([user, reply, { ...user, id: 3, createdAt: 3 }]))
    expect(screen.getAllByText(reply.content)).toHaveLength(2)
  } finally {
    if (previous) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  }
})
