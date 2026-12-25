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

export function IconPrompts(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3.5H13A1 1 0 0 1 14 4.5V10.5A1 1 0 0 1 13 11.5H6L3 14V4.5A1 1 0 0 1 3 3.5Z" />
      <path d="M5.5 6.8H10.5" />
      <path d="M5.5 9H8.8" />
    </svg>
  )
}

export function IconWorkflow(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="4" height="3.5" rx="1" />
      <rect x="10" y="2.5" width="4" height="3.5" rx="1" />
      <rect x="6" y="10" width="4" height="3.5" rx="1" />
      <path d="M4 6V8H12V6" />
      <path d="M8 8V10" />
    </svg>
  )
}

export function IconTree(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="3.5" r="1.75" />
      <circle cx="4" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <path d="M8 5.25V8.5" />
      <path d="M8 8.5L4 10.25" />
      <path d="M8 8.5L12 10.25" />
    </svg>
  )
}

export function IconConsole(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.5H13.5" />
      <path d="M2.5 8H13.5" />
      <path d="M2.5 11.5H13.5" />
      <circle cx="5.5" cy="4.5" r="1.3" fill="currentColor" />
      <circle cx="10.5" cy="8" r="1.3" fill="currentColor" />
      <circle cx="6.5" cy="11.5" r="1.3" fill="currentColor" />
    </svg>
  )
}

export function IconSend(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2L7.5 8.5" />
      <path d="M14 2L9.8 14L7.5 8.5L2 6.2L14 2Z" />
    </svg>
  )
}

export function IconCopy(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8V9.2A1.3 1.3 0 0 0 3.8 10.5H5.5" />
    </svg>
  )
}

export function IconCheck(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5L6.5 11.5L12.5 4.8" />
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

export function IconSearch(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L13.5 13.5" />
    </svg>
  )
}

export function IconPlus(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3.2V12.8" />
      <path d="M3.2 8H12.8" />
    </svg>
  )
}

export function IconStar({ filled = false }: { readonly filled?: boolean }): ReactNode {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2.2L9.8 5.9L13.8 6.5L10.9 9.3L11.6 13.3L8 11.4L4.4 13.3L5.1 9.3L2.2 6.5L6.2 5.9L8 2.2Z" />
    </svg>
  )
}

export function IconEdit(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.2 2.8L13.2 4.8L5.4 12.6L2.6 13.4L3.4 10.6L11.2 2.8Z" />
    </svg>
  )
}

export function IconTrash(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4.5H13" />
      <path d="M6 4.5V3H10V4.5" />
      <path d="M4.5 4.5L5.2 13H10.8L11.5 4.5" />
    </svg>
  )
}
