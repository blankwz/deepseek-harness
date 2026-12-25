import { describe, expect, it } from 'vitest'
import { VisualAnnotationStore } from '../src/client/visual-annotations.ts'

describe('VisualAnnotationStore', () => {
  it('clamps pin coordinates, reindexes on removal, and exports structured agent prompts', () => {
    const store = new VisualAnnotationStore()
    const p1 = store.addPin({
      targetPath: 'preview/index.html',
      x: 1.4,
      y: -0.2,
      selector: 'header > button.cta',
      elementText: 'Get Started',
      comment: 'Increase horizontal padding by 8px',
    })
    const p2 = store.addPin({
      targetPath: 'preview/index.html',
      x: 0.25,
      y: 0.5,
      comment: 'Align subtitle with heading left edge',
    })

    expect(p1.x).toBe(1)
    expect(p1.y).toBe(0)
    expect(p2.index).toBe(2)

    const formatted = store.formatForAgent('preview/index.html')
    expect(formatted).toContain('1. [preview/index.html @ (100%, 0%) selector=`header > button.cta` text="Get Started"] Increase horizontal padding by 8px')
    expect(formatted).toContain('2. [preview/index.html @ (25%, 50%)] Align subtitle with heading left edge')

    expect(store.removePin(p1.id)).toBe(true)
    expect(store.listOpenPins()[0]?.index).toBe(1)
  })
})
