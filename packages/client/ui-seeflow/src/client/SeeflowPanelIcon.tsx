/** Minimalist geometric SVG icon for the Seeflow sidebar entry (zero emojis). */

import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export function SeeflowPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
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
      <rect x="2" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="11.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="6.75" y="11" width="4.5" height="4.5" rx="1" />
      <path d="M6.5 4.75H11.5" />
      <path d="M4.25 7V9.25H9V11" />
      <path d="M13.75 7V9.25H9" />
    </svg>
  )
}
