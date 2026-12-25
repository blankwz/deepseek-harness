// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { VisualAnnotationHost } from '../src/client/VisualAnnotationOverlay.tsx'

describe('VisualAnnotationHost', () => {
  it('toggles annotation mode, drops a coordinate pin, and exports the prompt', () => {
    const onExportPrompt = vi.fn()
    render(
      <VisualAnnotationHost targetPath="demo/index.html" onExportPrompt={onExportPrompt}>
        <div>Preview Body</div>
      </VisualAnnotationHost>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Annotate' }))
    const capture = screen.getByTestId('visual-annotation-capture')
    vi.spyOn(capture, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })

    fireEvent.click(capture, { clientX: 100, clientY: 50 })
    fireEvent.change(screen.getByPlaceholderText('Describe the UI change at this location...'), {
      target: { value: 'Make CTA button wider' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add Pin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export (1)' }))

    expect(onExportPrompt).toHaveBeenCalledWith(expect.stringContaining('demo/index.html @ (50%, 50%)'))
    expect(onExportPrompt).toHaveBeenCalledWith(expect.stringContaining('Make CTA button wider'))
  })
})
