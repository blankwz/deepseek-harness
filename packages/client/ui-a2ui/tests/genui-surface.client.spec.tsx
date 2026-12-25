// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GenUiSurface } from '../src/client/GenUiSurface.tsx'

describe('GenUiSurface', () => {
  it('renders streaming partial JSX cards, toggles checklist items, and fires action callbacks', () => {
    const onAction = vi.fn()
    render(
      <GenUiSurface
        source={`
          <Card title="Release v0.0.4">
            <Metric label="Packages" value={9} />
            <Checklist>
              <CheckItem done={false}>Run Vitest</CheckItem>
            </Checklist>
            <Action label="Deploy" command="release:push" />
        `}
        onAction={onAction}
      />,
    )

    expect(screen.getByText('Release v0.0.4')).toBeTruthy()
    expect(screen.getByText('Streaming UI...')).toBeTruthy()

    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Deploy' }))
    expect(onAction).toHaveBeenCalledWith({ label: 'Deploy', command: 'release:push' })
  })
})
