/** Minimal linear SVG icons for the LessonDeck right-sidebar navigator (zero emojis). */
import type { ReactNode } from 'react'

export function IconGiantDeck(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2L13.5 5V11L8 14L2.5 11V5L8 2Z" />
      <path d="M8 8L13.5 5" />
      <path d="M8 8L2.5 5" />
      <path d="M8 8V14" />
    </svg>
  )
}

export function IconSend(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2L7.5 8.5" />
      <path d="M14 2L9.8 14L7.5 8.5L2 6.2L14 2Z" />
    </svg>
  )
}

export function IconRefresh(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 8A5.5 5.5 0 1 1 11.8 4" />
      <path d="M13.5 2.5V5.5H10.5" />
    </svg>
  )
}

export function IconTerminal(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M4.8 6.2L7 8L4.8 9.8" />
      <path d="M8.5 10H11.2" />
    </svg>
  )
}
