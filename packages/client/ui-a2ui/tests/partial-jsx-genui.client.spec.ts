import { describe, expect, it } from 'vitest'
import { extractGenUiSegments, parsePartialGenUiJsx } from '../src/client/partial-jsx-genui.ts'

describe('partial-jsx-genui', () => {
  it('parses complete whitelisted JSX and rejects unsafe tags', () => {
    const parsed = parsePartialGenUiJsx(`
      <Card title="Build Status" padded={true}>
        <Metric label="Tests" value={137} />
        <script>alert(1)</script>
        <Badge tone="ok">Passed</Badge>
      </Card>
    `)

    expect(parsed.complete).toBe(true)
    expect(parsed.rejectedTags).toEqual(['script'])
    expect(parsed.nodes).toHaveLength(1)
    const card = parsed.nodes[0]!
    expect(card.kind).toBe('element')
    if (card.kind === 'element') {
      expect(card.tag).toBe('Card')
      expect(card.props).toEqual({ title: 'Build Status', padded: true })
      expect(card.children.some(child => child.kind === 'element' && child.tag === 'Metric')).toBe(true)
    }
  })

  it('handles streaming unclosed tags and extracts mixed Markdown + GenUI segments', () => {
    const streaming = [
      'Here is the live summary:',
      '```genui',
      '<Card title="Deploy"><Checklist><CheckItem done={true}>Typecheck</CheckItem><CheckItem',
    ].join('\n')

    const segments = extractGenUiSegments(streaming)
    expect(segments).toHaveLength(2)
    expect(segments[0]?.kind).toBe('markdown')
    expect(segments[1]?.kind).toBe('genui')
    expect(segments[1]?.parsed?.complete).toBe(false)
    expect(segments[1]?.parsed?.nodes[0]?.kind).toBe('element')
  })
})
