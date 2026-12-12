import { expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChatInput } from './ChatInput'

it('中文选词回车不发送，结束输入后仅提交一次', () => {
  const send = vi.fn()
  render(<ChatInput onSend={send} />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: '地铁 6' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  expect(send).not.toHaveBeenCalled()
  expect(input).toHaveValue('地铁 6')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(send).toHaveBeenCalledExactlyOnceWith('地铁 6')
  expect(input).toHaveValue('')
})
