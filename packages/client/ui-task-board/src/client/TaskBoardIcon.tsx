/** Minimalist geometric SVG Kanban icon for the Task Board sidebar entry (zero emojis). */

import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export function TaskBoardIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.25" y="2.75" width="3.5" height="12.5" rx="0.8" />
      <rect x="7.25" y="2.75" width="3.5" height="8.5" rx="0.8" />
      <rect x="12.25" y="2.75" width="3.5" height="10.5" rx="0.8" />
    </svg>
  )
}
