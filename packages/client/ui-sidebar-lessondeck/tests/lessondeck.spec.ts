import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'
import {
  BUILTIN_DSH_PLAYBOOKS,
  buildGiantConsultPrompt,
  buildMountTechNodePrompt,
  buildPlaybookStagePrompt,
  DEFAULT_LESSONDECK_PREFS,
} from '../src/shared/contract.ts'

const EMOJI_RE = /\p{Extended_Pictographic}/u

describe('ui-sidebar-lessondeck contracts and locales', () => {
  it('enables all 4 autopilot switches by default', () => {
    expect(DEFAULT_LESSONDECK_PREFS).toEqual({
      autoGiantMode: true,
      autoPersonalRadar: true,
      autoCloudSync: true,
      autoDistillAndTree: true,
    })
  })

  it('builds self-contained Standing-on-Giants and Tech-Tree mount prompts', () => {
    const consult = buildGiantConsultPrompt('实现 SQLite 在线热备', '/proj/app', '/bin/lesson-gate')
    expect(consult).toContain('/bin/lesson-gate giant consult')
    expect(consult).toContain('/proj/app')

    const mount = buildMountTechNodePrompt(
      'browser-control',
      'cdp-bidi-transport',
      'CDP 异步连接器',
      'rust',
      '/proj/app',
      '/bin/lesson-gate',
    )
    expect(mount).toContain('tech-tree mount browser-control/cdp-bidi-transport --project "/proj/app" --lang rust')
  })

  it('interpolates playbook stage templates and handoff context', () => {
    const pb = BUILTIN_DSH_PLAYBOOKS[0]!
    const first = buildPlaybookStagePrompt(pb.stages[0]!, undefined, '/work/demo', 'lesson-gate')
    expect(first).not.toContain('承接上一阶段')
    const second = buildPlaybookStagePrompt(pb.stages[1]!, pb.stages[0], '/work/demo', 'lesson-gate')
    expect(second).toContain('承接上一阶段')
    expect(second).toContain('lesson-gate giant consult')
    expect(second).toContain('/work/demo')
  })

  it('contains zero Unicode emojis across locales and playbook copy', () => {
    for (const [k, v] of Object.entries(zh)) {
      expect(EMOJI_RE.test(v), `zh.${k}`).toBe(false)
    }
    for (const [k, v] of Object.entries(en)) {
      expect(EMOJI_RE.test(v), `en.${k}`).toBe(false)
    }
    for (const pb of BUILTIN_DSH_PLAYBOOKS) {
      expect(EMOJI_RE.test(`${pb.title} ${pb.summary}`)).toBe(false)
      for (const st of pb.stages) {
        expect(EMOJI_RE.test(`${st.name} ${st.goal} ${st.handoff} ${st.promptTemplate}`)).toBe(false)
      }
    }
  })
})
