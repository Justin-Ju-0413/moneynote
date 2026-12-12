import type { ReactNode } from 'react'

interface CardProps {
  children: ReactNode
  className?: string
  onClick?: () => void
}

export function Card({ children, className = '', onClick }: CardProps) {
  return (
    <div
      className={`border-t border-primary-200 bg-bg py-5 md:py-6 transition-colors ${onClick ? 'cursor-pointer hover:bg-primary-50/30 active:bg-primary-50/60' : ''} ${className}`}
      onClick={onClick}
    >
      {children}
    </div>
  )
}
