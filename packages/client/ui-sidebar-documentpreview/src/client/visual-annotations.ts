/**
 * Lody-inspired Visual Preview Annotation Overlay model.
 * Captures normalized viewport pin coordinates (0..1), optional CSS selector
 * and bounding box metadata, and serializes annotations into a structured
 * UI revision prompt for the coding agent.
 */

export interface NormalizedBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface VisualAnnotationPin {
  readonly id: string
  readonly index: number
  readonly targetPath: string
  readonly x: number
  readonly y: number
  readonly comment: string
  readonly selector?: string
  readonly elementText?: string
  readonly box?: NormalizedBox
  readonly resolved: boolean
  readonly createdAt: number
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, Number(value.toFixed(4))))
}

/** Manages visual preview annotations for one document or HTML preview tab. */
export class VisualAnnotationStore {
  private pins: VisualAnnotationPin[] = []
  private seq = 0

  addPin(input: {
    readonly targetPath: string
    readonly x: number
    readonly y: number
    readonly comment: string
    readonly selector?: string
    readonly elementText?: string
    readonly box?: NormalizedBox
  }): VisualAnnotationPin {
    this.seq += 1
    const pin: VisualAnnotationPin = {
      id: `vpin-${String(this.seq)}`,
      index: this.pins.length + 1,
      targetPath: input.targetPath.trim(),
      x: clampUnit(input.x),
      y: clampUnit(input.y),
      comment: input.comment.trim(),
      ...(input.selector ? { selector: input.selector.trim() } : {}),
      ...(input.elementText ? { elementText: input.elementText.trim().slice(0, 120) } : {}),
      ...(input.box
        ? {
            box: {
              x: clampUnit(input.box.x),
              y: clampUnit(input.box.y),
              width: clampUnit(input.box.width),
              height: clampUnit(input.box.height),
            },
          }
        : {}),
      resolved: false,
      createdAt: Date.now(),
    }
    this.pins.push(pin)
    return pin
  }

  updateComment(id: string, comment: string): boolean {
    const idx = this.pins.findIndex(pin => pin.id === id)
    if (idx === -1) return false
    this.pins[idx] = { ...this.pins[idx]!, comment: comment.trim() }
    return true
  }

  resolvePin(id: string, resolved = true): boolean {
    const idx = this.pins.findIndex(pin => pin.id === id)
    if (idx === -1) return false
    this.pins[idx] = { ...this.pins[idx]!, resolved }
    return true
  }

  removePin(id: string): boolean {
    const next = this.pins.filter(pin => pin.id !== id)
    if (next.length === this.pins.length) return false
    this.pins = next.map((pin, idx) => ({ ...pin, index: idx + 1 }))
    return true
  }

  listOpenPins(targetPath?: string): readonly VisualAnnotationPin[] {
    return this.pins.filter(pin => !pin.resolved && (targetPath === undefined || pin.targetPath === targetPath))
  }

  /** Export open visual pins into a structured UI edit instruction for the Agent. */
  formatForAgent(targetPath?: string): string {
    const open = this.listOpenPins(targetPath)
    if (open.length === 0) return ''
    const lines = ['Visual preview annotations to address:']
    for (const pin of open) {
      const coords = `(${String(Math.round(pin.x * 100))}%, ${String(Math.round(pin.y * 100))}%)`
      const selectorPart = pin.selector ? ` selector=\`${pin.selector}\`` : ''
      const textPart = pin.elementText ? ` text="${pin.elementText}"` : ''
      lines.push(`${String(pin.index)}. [${pin.targetPath} @ ${coords}${selectorPart}${textPart}] ${pin.comment}`)
    }
    return lines.join('\n')
  }
}
