/**
 * @deepseek-ai/dsh-sandbox-wasm
 * In-process QuickJS WASM sandbox for isolated untrusted JavaScript execution.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { getQuickJS } from 'quickjs-emscripten'

export const name = 'sandbox-wasm'
export const inject = ['tools']

const DEFAULT_MEMORY_LIMIT_BYTES = 16 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 3000
const MAX_TIMEOUT_MS = 15000
const MAX_LOGS = 200
const MAX_LOG_LINE_CHARS = 4096

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

/**
 * Execute untrusted JS code inside a fresh QuickJS WASM runtime with strict
 * memory cap, CPU deadline interrupt, captured console output, and cleanup.
 */
export async function evalInWasmSandbox(code, options = {}) {
  if (typeof code !== 'string' || !code.trim()) {
    throw new Error('code must be a non-empty string')
  }
  const memoryLimitBytes = Number.isFinite(options.memoryLimitBytes) && options.memoryLimitBytes > 0
    ? Math.min(Math.floor(options.memoryLimitBytes), 64 * 1024 * 1024)
    : DEFAULT_MEMORY_LIMIT_BYTES
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? Math.min(Math.floor(options.timeoutMs), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS

  const QuickJS = await getQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(memoryLimitBytes)
  runtime.setMaxStackSize(1024 * 512)

  const deadline = Date.now() + timeoutMs
  let timedOut = false
  runtime.setInterruptHandler(() => {
    if (Date.now() > deadline) {
      timedOut = true
      return true
    }
    return false
  })

  const vm = runtime.newContext()
  const logs = []
  const startedAt = Date.now()

  try {
    // Inject read-only INPUT JSON if provided
    if (options.input !== undefined) {
      const serialized = JSON.stringify(options.input)
      const inputHandle = vm.newString(serialized)
      vm.setProp(vm.global, '__DSH_RAW_INPUT__', inputHandle)
      inputHandle.dispose()
      const initInput = vm.evalCode('globalThis.INPUT = Object.freeze(JSON.parse(__DSH_RAW_INPUT__)); delete globalThis.__DSH_RAW_INPUT__;')
      if (initInput.error) {
        const errDump = vm.dump(initInput.error)
        initInput.error.dispose()
        throw new Error(`Failed to inject INPUT: ${JSON.stringify(errDump)}`)
      }
      initInput.value.dispose()
    }

    // Bind console.log / console.error with per-line length cap to protect host memory
    const formatLogArgs = (argHandles) => {
      const joined = argHandles.map((h) => {
        const val = vm.dump(h)
        return typeof val === 'string' ? val : JSON.stringify(val)
      }).join(' ')
      return joined.length > MAX_LOG_LINE_CHARS ? `${joined.slice(0, MAX_LOG_LINE_CHARS)}...[truncated]` : joined
    }
    const logFn = vm.newFunction('log', (...argHandles) => {
      if (logs.length >= MAX_LOGS) return
      logs.push({ level: 'log', text: formatLogArgs(argHandles) })
    })
    const errFn = vm.newFunction('error', (...argHandles) => {
      if (logs.length >= MAX_LOGS) return
      logs.push({ level: 'error', text: formatLogArgs(argHandles) })
    })
    const consoleObj = vm.newObject()
    vm.setProp(consoleObj, 'log', logFn)
    vm.setProp(consoleObj, 'error', errFn)
    vm.setProp(consoleObj, 'warn', errFn)
    vm.setProp(vm.global, 'console', consoleObj)
    logFn.dispose()
    errFn.dispose()
    consoleObj.dispose()

    const result = vm.evalCode(code, 'sandbox.js')
    const durationMs = Date.now() - startedAt

    if (result.error) {
      const dumpedError = vm.dump(result.error)
      result.error.dispose()
      return {
        ok: false,
        timedOut,
        durationMs,
        error: dumpedError,
        logs,
      }
    }

    const value = vm.dump(result.value)
    result.value.dispose()
    return {
      ok: true,
      timedOut: false,
      durationMs,
      result: value,
      logs,
    }
  } finally {
    vm.dispose()
    runtime.dispose()
  }
}

export function apply(ctx) {
  let totalRuns = 0

  const tools = [
    defineTool({
      name: 'sandbox_wasm_eval',
      host: 'independent',
      description: 'Execute untrusted JavaScript code inside an isolated in-process QuickJS WASM sandbox with strict memory and CPU timeout limits.',
      parameters: {
        code: { type: 'string', required: true, description: 'JavaScript source code to evaluate inside the isolated WASM VM' },
        input_json: { type: 'string', description: 'Optional JSON string exposed as frozen globalThis.INPUT inside the sandbox' },
        timeout_ms: { type: 'number', description: 'Execution timeout in milliseconds (default 3000, max 15000)' },
        memory_limit_mb: { type: 'number', description: 'Heap memory cap in MB (default 16, max 64)' },
      },
      async execute(args) {
        totalRuns += 1
        let parsedInput
        if (typeof args.input_json === 'string' && args.input_json.trim()) {
          parsedInput = JSON.parse(args.input_json)
        }
        return evalInWasmSandbox(args.code, {
          input: parsedInput,
          timeoutMs: args.timeout_ms,
          memoryLimitBytes: Number.isFinite(args.memory_limit_mb) ? args.memory_limit_mb * 1024 * 1024 : undefined,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'sandbox_wasm_status',
      host: 'independent',
      description: 'Check in-process QuickJS WASM sandbox readiness and execution counters.',
      parameters: {},
      async execute() {
        return {
          engine: 'quickjs-emscripten',
          mode: 'in-process-wasm',
          defaultMemoryLimitMb: DEFAULT_MEMORY_LIMIT_BYTES / (1024 * 1024),
          defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
          totalRuns,
        }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `sandbox-wasm: ${tool.name}`)
  }
}
