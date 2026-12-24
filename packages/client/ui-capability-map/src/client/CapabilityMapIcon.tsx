/** Minimalist linear geometric SVG icon for the Capability Map sidebar entry (zero emojis). */

import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export function CapabilityMapIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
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
      <circle cx="3.5" cy="9" r="2" />
      <circle cx="14.5" cy="4" r="2" />
      <circle cx="14.5" cy="9" r="2" />
      <circle cx="14.5" cy="14" r="2" />
      <path d="M5.5 9H12.5" />
      <path d="M8.5 9V4H12.5" />
      <path d="M8.5 9V14H12.5" />
    </svg>
  )
}
