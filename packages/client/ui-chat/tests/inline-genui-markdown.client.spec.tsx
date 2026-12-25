// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  extractInlineGenUiSegments,
  GENUI_ACTION_EVENT,
  hasGenUiFence,
  InlineGenUiFence,
} from '../src/client/chat/InlineGenUiFence.tsx'

afterEach(() => { cleanup() })

describe('InlineGenUiFence & AssistantMarkdown integration helpers', () => {
  it('detects genui and jsx-ui fences without matching plain markdown', () => {
    expect(hasGenUiFence('Hello world\n```ts\nconst x = 1\n```')).toBe(false)
    expect(hasGenUiFence('Summary:\n```genui\n<Card title="A" />\n```')).toBe(true)
    expect(hasGenUiFence('Live:\n```jsx-ui\n<Metric label="Latency" value="42ms" />')).toBe(true)
  })

  it('splits interleaved markdown prose and genui fences including unclosed streaming blocks', () => {
    const md = [
      'Before text',
      '```genui',
      '<Card title="Status"><Badge tone="ok">Healthy</Badge></Card>',
      '```',
      'Middle text',
      '```jsx-ui',
      '<Card title="Streaming"><Metric label="TPS" value="88"',
    ].join('\n')

    const segments = extractInlineGenUiSegments(md)
    expect(segments.map(s => s.kind)).toEqual(['markdown', 'genui', 'markdown', 'genui'])
    expect(segments[0]!.content).toContain('Before text')
    expect(segments[1]!.content).toContain('<Card title="Status">')
    expect(segments[3]!.content).toContain('<Card title="Streaming">')
  })

  it('renders interactive checklist, metrics, strips disallowed tags, and dispatches action event', () => {
    const onAction = vi.fn()
    const listener = (e: Event): void => {
      onAction((e as CustomEvent).detail)
    }
    window.addEventListener(GENUI_ACTION_EVENT, listener)

    try {
      const source = `
        <Card title="Build Summary">
          <Metric label="Passed" value={142} />
          <Badge tone="ok">Green</Badge>
          <script>alert("xss")</script>
          <Checklist>
            <CheckItem done={false}>Verify tsc</CheckItem>
          </Checklist>
          <Action label="Run Tests" command="pnpm test" />
        </Card>
      `
      const { container } = render(<InlineGenUiFence source={source} />)

      expect(screen.getByText('Build Summary')).toBeTruthy()
      expect(screen.getByText('142')).toBeTruthy()
      expect(screen.getByText('Green')).toBeTruthy()
      expect(container.querySelector('script')).toBeNull()

      const checkbox = screen.getByRole('checkbox') as HTMLInputElement
      expect(checkbox.checked).toBe(false)
      fireEvent.click(checkbox)
      expect(checkbox.checked).toBe(true)

      fireEvent.click(screen.getByRole('button', { name: 'Run Tests' }))
      expect(onAction).toHaveBeenCalledWith({ label: 'Run Tests', command: 'pnpm test' })
    } finally {
      window.removeEventListener(GENUI_ACTION_EVENT, listener)
    }
  })

  it('marks incomplete streaming fences with streaming indicator', () => {
    const { container } = render(
      <InlineGenUiFence source='<Card title="Loading"><Metric label="Progress" value="60%" />' streaming />,
    )
    const root = container.querySelector('[data-inline-genui]')
    expect(root?.getAttribute('data-genui-complete')).toBe('false')
    expect(screen.getByText('Streaming UI...')).toBeTruthy()
  })
})
