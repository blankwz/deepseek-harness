import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as DesktopHarness from '../src/index.js'
import { probeDesktopHarnesses, selectPptEngineBackend, type PythonProbeStatus } from '../src/probe.js'

describe('@deepseek-ai/dsh-desktop-harness', () => {
  it('selects PPT engine backend in priority order: wps-com -> office-com -> python-pptx -> unavailable', () => {
    const pyWithCom: PythonProbeStatus = {
      executable: 'python',
      version: '3.13.0',
      modules: { win32com: true, pptx: true },
    }
    expect(selectPptEngineBackend(pyWithCom, ['KWPP.Application', 'PowerPoint.Application'])).toBe('wps-com')
    expect(selectPptEngineBackend(pyWithCom, ['PowerPoint.Application'])).toBe('office-com')
    expect(selectPptEngineBackend(pyWithCom, [])).toBe('python-pptx')

    const pyNoBackends: PythonProbeStatus = {
      executable: 'python',
      version: '3.13.0',
      modules: { win32com: false, pptx: false },
    }
    expect(selectPptEngineBackend(pyNoBackends, ['KWPP.Application'])).toBe('unavailable')

    const noPython: PythonProbeStatus = {
      executable: null,
      version: null,
      modules: {},
    }
    expect(selectPptEngineBackend(noPython, ['KWPP.Application'])).toBe('unavailable')
  })

  it('probes host environment and returns a well-formed report', async () => {
    const report = await probeDesktopHarnesses()
    expect(report.platform).toBe(process.platform)
    expect(typeof report.probedAt).toBe('string')
    expect(report.targets).toHaveProperty('wps')
    expect(report.targets).toHaveProperty('zotero')
    expect(report.targets).toHaveProperty('photoshop')
    expect(report.targets).toHaveProperty('illustrator')
    expect(['wps-com', 'office-com', 'python-pptx', 'unavailable']).toContain(report.pptEngineBackend)
  })

  it('registers skills, 3-tier system prompt, and tools in Cordis context', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '', personaSuffix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(DesktopHarness, { exposeUnavailable: true })

    try {
      const catalog = await ctx.skills.list()
      const skillNames = catalog.map(s => s.name)
      expect(skillNames).toContain('desktop-harness')
      expect(skillNames).toContain('harness-builder')
      expect(skillNames).toContain('harness-wps')
      expect(skillNames).toContain('harness-zotero')
      expect(skillNames).toContain('harness-photoshop')
      expect(skillNames).toContain('harness-illustrator')

      const loadedMaster = await ctx.skills.get('desktop-harness')
      expect(loadedMaster?.content).toContain('3-Tier Execution Priority')
      expect(loadedMaster?.content).toContain('Host Probe Snapshot')

      const loadedBuilder = await ctx.skills.get('harness-builder')
      expect(loadedBuilder?.content).toContain('7-Phase Construction Workflow')

      const assembled = await ctx.systemPrompt.assemble({})
      const promptText = assembled.sections.map(s => s.text).join('\n')
      expect(promptText).toContain('[Desktop Control Policy - CLI Harness First]')
      expect(promptText).toContain('desktop_harness_status')

      const toolNames = ctx.tools.getAll().map(t => t.name)
      expect(toolNames).toContain('desktop_harness_status')
      expect(toolNames).toContain('desktop_harness_render_ppt')

      const statusTool = ctx.tools.get('desktop_harness_status')
      expect(statusTool).toBeDefined()
      const statusOut = await statusTool!.execute({}, {} as never)
      const parsedStatus = JSON.parse(String(statusOut)) as { targets?: Record<string, unknown> }
      expect(parsedStatus.targets).toHaveProperty('wps')

      const renderTool = ctx.tools.get('desktop_harness_render_ppt')
      expect(renderTool).toBeDefined()
      const dir = await mkdtemp(join(tmpdir(), 'dsh-harness-test-'))
      try {
        const specPath = join(dir, 'slides.json')
        const outputPath = join(dir, 'out.pptx')
        await writeFile(specPath, JSON.stringify({
          theme: 'academic_blue',
          slides: [
            { type: 'cover', title: 'DSH Desktop Harness', subtitle: 'Dry-run validation' },
            { type: 'content', title: 'Overview', bullets: ['L1 CLI Harness', 'L2 Protocol', 'L3 CUA'] },
          ],
        }), 'utf8')

        const renderOut = await renderTool!.execute({
          specPath,
          outputPath,
          dryRun: true,
        }, {} as never)
        const parsedRender = JSON.parse(String(renderOut)) as { ok?: boolean; dryRun?: boolean; slideCount?: number }
        expect(parsedRender.ok).toBe(true)
        expect(parsedRender.dryRun).toBe(true)
        expect(parsedRender.slideCount).toBe(2)

        const badBackendOut = await renderTool!.execute({
          specPath,
          outputPath,
          backend: 'invalid-engine',
          dryRun: true,
        }, {} as never)
        const parsedBad = JSON.parse(String(badBackendOut)) as { ok?: boolean; error?: string }
        expect(parsedBad.ok).toBe(false)
        expect(parsedBad.error).toContain('Invalid backend')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('hides unavailable app skills when exposeUnavailable is false', async () => {
    const ctx = new Context()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(DesktopHarness, { exposeUnavailable: false })
    try {
      const report = await probeDesktopHarnesses()
      const catalog = await ctx.skills.list()
      const skillNames = catalog.map(s => s.name)
      expect(skillNames).toContain('desktop-harness')
      if (!report.targets.zotero?.ready) {
        expect(skillNames).not.toContain('harness-zotero')
      }
      if (!report.targets.illustrator?.ready) {
        expect(skillNames).not.toContain('harness-illustrator')
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('auto-discovers third-party cli-anything-* binaries as dynamic skills and refreshes on demand', async () => {
    const binDir = await mkdtemp(join(tmpdir(), 'dsh-harness-bin-'))
    const ext = process.platform === 'win32' ? '.cmd' : ''
    const cliFile = join(binDir, `cli-anything-demo${ext}`)
    await writeFile(
      cliFile,
      process.platform === 'win32'
        ? '@echo off\r\necho demo-cli help output\r\n'
        : '#!/bin/sh\necho "demo-cli help output"\n',
      'utf8',
    )

    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '', personaSuffix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(DesktopHarness, {
      exposeUnavailable: false,
      extraSearchDirs: [binDir],
    })

    try {
      const initialCatalog = await ctx.skills.list()
      expect(initialCatalog.map(s => s.name)).toContain('harness-demo')

      const loaded = await ctx.skills.get('harness-demo')
      expect(loaded?.content).toContain('cli-anything-demo')
      expect(loaded?.content).toContain(cliFile)
      expect(loaded?.content).toContain('demo-cli help output')

      const execTool = ctx.tools.get('desktop_harness_exec')
      expect(execTool).toBeDefined()
      const execOut = await execTool!.execute({ target: 'demo', args: ['--help'] }, {} as never)
      const parsedExec = JSON.parse(String(execOut)) as { ok?: boolean; stdout?: string; exitCode?: number }
      expect(parsedExec.ok).toBe(true)
      expect(parsedExec.exitCode).toBe(0)
      expect(parsedExec.stdout).toContain('demo-cli help output')

      const unknownOut = await execTool!.execute({ target: 'nonexistent-app', args: ['--help'] }, {} as never)
      const parsedUnknown = JSON.parse(String(unknownOut)) as { ok?: boolean; error?: string }
      expect(parsedUnknown.ok).toBe(false)
      expect(parsedUnknown.error).toContain('not installed')

      // Add a second CLI after startup and refresh via desktop_harness_status(refresh: true).
      const hotFile = join(binDir, `cli-anything-hotload${ext}`)
      await writeFile(
        hotFile,
        process.platform === 'win32' ? '@echo off\r\necho hotload\r\n' : '#!/bin/sh\necho hotload\n',
        'utf8',
      )
      const statusTool = ctx.tools.get('desktop_harness_status')
      expect(statusTool).toBeDefined()
      await statusTool!.execute({ refresh: true }, {} as never)

      const refreshedCatalog = await ctx.skills.list()
      expect(refreshedCatalog.map(s => s.name)).toContain('harness-hotload')
    } finally {
      await ctx.fiber.dispose()
      await rm(binDir, { recursive: true, force: true })
    }
  })

  it('validates outputPath extension and per-layout slides.json schema errors', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '', personaSuffix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(DesktopHarness, { exposeUnavailable: false })
    const dir = await mkdtemp(join(tmpdir(), 'dsh-harness-val-'))

    try {
      const renderTool = ctx.tools.get('desktop_harness_render_ppt')
      expect(renderTool).toBeDefined()

      const badExtSpec = join(dir, 'ok.json')
      await writeFile(badExtSpec, JSON.stringify({ slides: [{ type: 'cover', title: 'Hi' }] }), 'utf8')
      const badExtOut = await renderTool!.execute({
        specPath: badExtSpec,
        outputPath: join(dir, 'wrong.pdf'),
        dryRun: true,
      }, {} as never)
      const parsedBadExt = JSON.parse(String(badExtOut)) as { ok?: boolean; error?: string }
      expect(parsedBadExt.ok).toBe(false)
      expect(parsedBadExt.error).toContain('.pptx')

      const badSchemaSpec = join(dir, 'bad-table.json')
      await writeFile(badSchemaSpec, JSON.stringify({
        slides: [{ type: 'table', title: 'Missing cols' }],
      }), 'utf8')
      const badSchemaOut = await renderTool!.execute({
        specPath: badSchemaSpec,
        outputPath: join(dir, 'out.pptx'),
        dryRun: true,
      }, {} as never)
      const parsedSchema = JSON.parse(String(badSchemaOut)) as { ok?: boolean; validationErrors?: string[] }
      expect(parsedSchema.ok).toBe(false)
      expect(parsedSchema.validationErrors?.[0]).toContain('columns')

      // Validate all 12 supported slide layouts + speaker notes via dryRun.
      const fullSpecPath = join(dir, 'all-12-layouts.json')
      await writeFile(fullSpecPath, JSON.stringify({
        theme: 'emerald_green',
        slides: [
          { type: 'cover', title: 'Cover', subtitle: 'Sub', notes: 'Opening note' },
          { type: 'section', title: 'Part 1' },
          { type: 'content', title: 'Bullets', bullets: ['A', 'B'] },
          { type: 'two_column', title: 'Compare', left: { title: 'L', bullets: ['1'] }, right: { title: 'R', bullets: ['2'] } },
          { type: 'cards_2x3', title: 'Grid', cards: [{ title: 'C1', body: 'B1' }] },
          { type: 'cards_1x4_info', title: 'Info', cards: [{ title: 'I1', body: 'B1' }] },
          { type: 'kpi_row', title: 'KPIs', metrics: [{ label: 'Latency', value: '95ms', delta: '-77%' }] },
          { type: 'bar_chart', title: 'Growth', unit: '%', series: [{ label: 'Q1', value: 12 }, { label: 'Q2', value: 28 }] },
          { type: 'table', title: 'Table', columns: ['K', 'V'], rows: [['a', '1']] },
          { type: 'timeline_horiz', title: 'Timeline', steps: [{ label: 'S1', detail: 'D1' }] },
          { type: 'tagline_bar', title: 'Takeaway', tagline: 'Ship fast' },
          { type: 'image', title: 'Diagram', imagePath: 'chart.png', caption: 'Fig 1' },
        ],
      }), 'utf8')
      const fullOut = await renderTool!.execute({
        specPath: fullSpecPath,
        outputPath: join(dir, 'full.pptx'),
        dryRun: true,
      }, {} as never)
      const parsedFull = JSON.parse(String(fullOut)) as { ok?: boolean; dryRun?: boolean; slideCount?: number }
      expect(parsedFull.ok).toBe(true)
      expect(parsedFull.dryRun).toBe(true)
      expect(parsedFull.slideCount).toBe(12)
    } finally {
      await ctx.fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('resolves default Config({}) cleanly for zero-config cordis.patch.yml mounting', () => {
    const resolved = DesktopHarness.Config({})
    expect(resolved.exposeUnavailable).toBe(false)
    expect(resolved.renderTimeoutMs).toBe(120000)
  })

  it('serializes concurrent COM renders in FIFO order and skips aborted queued tasks', async () => {
    const queue = DesktopHarness.createSerialQueue()
    const events: string[] = []
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolveGate) => { releaseFirst = resolveGate })

    const p1 = queue.enqueue(async () => {
      events.push('t1:start')
      await firstGate
      events.push('t1:end')
      return 'r1'
    })

    const ac2 = new AbortController()
    const p2 = queue.enqueue(async () => {
      events.push('t2:should-not-run')
      return 'r2'
    }, ac2.signal)

    const p3 = queue.enqueue(async () => {
      events.push('t3:start')
      events.push('t3:end')
      return 'r3'
    })

    ac2.abort()
    await expect(p2).rejects.toThrow('cancelled')
    expect(events).toEqual(['t1:start'])

    releaseFirst()
    expect(await p1).toBe('r1')
    expect(await p3).toBe('r3')
    expect(events).toEqual(['t1:start', 't1:end', 't3:start', 't3:end'])
    queue.dispose()
  })

  it('exposes presentCall metadata with previewable file locations on tools', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '', personaSuffix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(DesktopHarness, { exposeUnavailable: false })

    try {
      const renderTool = ctx.tools.get('desktop_harness_render_ppt')
      expect(typeof renderTool?.presentCall).toBe('function')
      const editPres = renderTool!.presentCall!({ specPath: 'slides.json', outputPath: 'out/deck.pptx' })
      expect(editPres).toMatchObject({
        card: 'generic',
        kind: 'edit',
        locations: [{ path: 'out/deck.pptx' }, { path: 'slides.json' }],
      })

      const dryPres = renderTool!.presentCall!({ specPath: 'slides.json', outputPath: 'out/deck.pptx', dryRun: true })
      expect(dryPres).toMatchObject({ card: 'generic', kind: 'read' })

      const execTool = ctx.tools.get('desktop_harness_exec')
      expect(execTool?.presentCall?.({ target: 'wps', args: ['--help'] })).toMatchObject({
        card: 'generic',
        kind: 'execute',
      })

      const statusTool = ctx.tools.get('desktop_harness_status')
      expect(statusTool?.presentCall?.({ refresh: true })).toMatchObject({
        card: 'generic',
        kind: 'read',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
