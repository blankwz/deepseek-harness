/**
 * QuickBash v2 compatible schema, tolerant JSON extractor, validator,
 * scan/update prompt builders, and command-to-task inference.
 */

export type TaskStage = 'install' | 'dev' | 'build' | 'run' | 'test' | 'tool'

export const TASK_STAGES: readonly TaskStage[] = ['run', 'dev', 'build', 'install', 'test', 'tool']

export interface TaskEnsure {
  path?: string
  installCmd?: string
}

export interface TaskArgSpec {
  name: string
  placeholder?: string
  default?: string
}

export interface TaskOpenResult {
  kind?: 'url' | 'exe' | 'folder' | string
  target?: string
  args?: string
  auto?: boolean
}

export interface TaskReadiness {
  kind: 'tcp' | 'http' | 'log'
  host?: string
  port?: number
  url?: string
  status?: number
  text?: string
  timeoutMs?: number
}

export interface QuickBashTask {
  id?: string
  name: string
  stage?: TaskStage
  description?: string
  type?: string
  icon?: string
  command: string
  workingDir?: string
  env?: Record<string, string>
  args?: string[]
  ensure?: TaskEnsure | null
  keepWindow?: boolean
  parallel?: boolean
  delayMs?: number
  elevate?: boolean
  auto?: boolean
  hidden?: boolean
  disabled?: boolean
  disabledReason?: string
  argsSpec?: TaskArgSpec[] | null
  openUrl?: string
  openResult?: TaskOpenResult | null
  port?: number
  dependsOn?: string[]
  readiness?: TaskReadiness | null
}

export interface QuickBashProject {
  name?: string
  type?: string
  path?: string
  group?: string
  tags?: string[]
  launchConcurrency?: number
  techStack?: Record<string, string[]>
}

export interface QuickBashDocument {
  schemaVersion: number
  revision?: number
  project: QuickBashProject
  tasks: QuickBashTask[]
}

export interface RunnerConfigPayload {
  ok: boolean
  exists: boolean
  quickbashDirExists: boolean
  source: 'update.json' | 'launchers.json' | 'none'
  revision: number
  mtimeMs?: number
  platform: string
  cwd: string
  projectName: string
  document: QuickBashDocument
  error?: string
}

export interface ValidationIssue {
  level: 'error' | 'warn'
  path: string
  message: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeStage(raw: unknown, command = '', name = ''): TaskStage {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'install' || lower === 'dev' || lower === 'build' || lower === 'run' || lower === 'test' || lower === 'tool') {
      return lower
    }
  }
  const text = `${name} ${command}`.toLowerCase()
  if (/\b(install|ci|sync|restore|deps|venv|setup|init|migrate)\b|安装|依赖|初始化/.test(text)) return 'install'
  if (/\b(test|vitest|jest|pytest|spec|e2e|playwright|cargo test|go test)\b|测试/.test(text)) return 'test'
  if (/\b(build|bundle|compile|package|release|publish|dist|docker build|tauri build)\b|构建|打包|编译|发布/.test(text)) return 'build'
  if (/\b(dev|serve|watch|hmr|hot|storybook|tauri dev|uvicorn.*--reload)\b|开发|调试/.test(text)) return 'dev'
  if (/\b(lint|fmt|format|clean|check|clippy|ruff|prettier|eslint|typecheck|tsc|down|stop)\b|检查|清理|格式化/.test(text)) return 'tool'
  return 'run'
}

export function extractJsonText(rawText: string): string | null {
  const trimmed = rawText.trim()
  if (!trimmed) return null

  const fencedMatches = [...trimmed.matchAll(/```(?:json|jsonc)?\s*\r?\n([\s\S]*?)```/gi)]
  for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
    const candidate = fencedMatches[i]?.[1]?.trim()
    if (candidate && (candidate.startsWith('{') || candidate.startsWith('['))) {
      return candidate
    }
  }

  // Balanced scan from first '{' or '['
  const startObj = trimmed.indexOf('{')
  const startArr = trimmed.indexOf('[')
  let start = -1
  let openChar = '{'
  let closeChar = '}'
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) {
    start = startObj
  }
  else if (startArr >= 0) {
    start = startArr
    openChar = '['
    closeChar = ']'
  }
  if (start < 0) return null

  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (inString) {
      if (escaped) {
        escaped = false
      }
      else if (ch === '\\') {
        escaped = true
      }
      else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === openChar) depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) {
        return trimmed.slice(start, i + 1)
      }
    }
  }
  return null
}

function normalizeTask(raw: unknown, index: number): QuickBashTask | null {
  if (!isObject(raw)) return null
  const command = typeof raw.command === 'string' ? raw.command.trim() : ''
  if (!command) return null
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim()
    : inferTaskFromCommand(command).name
  const stage = normalizeStage(raw.stage, command, name)

  const args: string[] | undefined = Array.isArray(raw.args)
    ? raw.args.map(item => String(item)).filter(item => item.length > 0)
    : typeof raw.args === 'string' && raw.args.trim()
      ? raw.args.trim().split(/\s+/)
      : undefined

  let env: Record<string, string> | undefined
  if (isObject(raw.env)) {
    const entries = Object.entries(raw.env)
      .filter(([k, v]) => k.trim().length > 0 && v !== undefined && v !== null)
      .map(([k, v]) => [k.trim(), String(v)] as const)
    if (entries.length > 0) env = Object.fromEntries(entries)
  }

  const task: QuickBashTask = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `task-${index + 1}`,
    name,
    stage,
    command,
  }
  if (typeof raw.description === 'string' && raw.description.trim()) task.description = raw.description.trim()
  if (typeof raw.type === 'string' && raw.type.trim()) task.type = raw.type.trim()
  if (typeof raw.icon === 'string' && raw.icon.trim()) task.icon = raw.icon.trim()
  if (typeof raw.workingDir === 'string' && raw.workingDir.trim()) task.workingDir = raw.workingDir.trim()
  if (env) task.env = env
  if (args && args.length > 0) task.args = args
  if (typeof raw.keepWindow === 'boolean') task.keepWindow = raw.keepWindow
  if (typeof raw.parallel === 'boolean') task.parallel = raw.parallel
  if (typeof raw.delayMs === 'number' && Number.isFinite(raw.delayMs) && raw.delayMs >= 0) task.delayMs = Math.floor(raw.delayMs)
  if (typeof raw.elevate === 'boolean') task.elevate = raw.elevate
  if (typeof raw.auto === 'boolean') task.auto = raw.auto
  if (typeof raw.hidden === 'boolean') task.hidden = raw.hidden
  if (typeof raw.disabled === 'boolean') task.disabled = raw.disabled
  if (typeof raw.disabledReason === 'string' && raw.disabledReason.trim()) task.disabledReason = raw.disabledReason.trim()
  if (typeof raw.openUrl === 'string' && /^https?:\/\//i.test(raw.openUrl.trim())) task.openUrl = raw.openUrl.trim()
  if (typeof raw.port === 'number' && Number.isInteger(raw.port) && raw.port >= 1 && raw.port <= 65535) task.port = raw.port
  if (isObject(raw.ensure)) {
    const path = typeof raw.ensure.path === 'string' ? raw.ensure.path.trim() : undefined
    const installCmd = typeof raw.ensure.installCmd === 'string' ? raw.ensure.installCmd.trim() : undefined
    if (path || installCmd) task.ensure = { ...(path ? { path } : {}), ...(installCmd ? { installCmd } : {}) }
  }
  if (Array.isArray(raw.argsSpec)) {
    const specs = raw.argsSpec
      .filter(isObject)
      .filter(s => typeof s.name === 'string' && s.name.trim().length > 0)
      .map(s => ({
        name: String(s.name).trim(),
        ...(typeof s.placeholder === 'string' ? { placeholder: s.placeholder } : {}),
        ...(typeof s.default === 'string' ? { default: s.default } : {}),
      }))
    if (specs.length > 0) task.argsSpec = specs
  }
  if (isObject(raw.openResult) && typeof raw.openResult.target === 'string' && raw.openResult.target.trim()) {
    task.openResult = {
      kind: typeof raw.openResult.kind === 'string' ? raw.openResult.kind : 'url',
      target: raw.openResult.target.trim(),
      ...(typeof raw.openResult.args === 'string' ? { args: raw.openResult.args } : {}),
      ...(typeof raw.openResult.auto === 'boolean' ? { auto: raw.openResult.auto } : {}),
    }
  }
  if (Array.isArray(raw.dependsOn)) {
    const deps = raw.dependsOn.filter(d => typeof d === 'string' && d.trim().length > 0).map(d => d.trim())
    if (deps.length > 0) task.dependsOn = deps
  }
  return task
}

export function parseQuickBashJson(rawText: string, fallbackCwd = '', fallbackName = ''): {
  document: QuickBashDocument
  issues: ValidationIssue[]
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText.trim())
  }
  catch {
    const extracted = extractJsonText(rawText)
    if (!extracted) {
      throw new Error('未找到合法的 JSON 对象或任务数组')
    }
    parsed = JSON.parse(extracted)
  }

  let projectObj: Record<string, unknown> = {}
  let rawTasks: unknown[] = []
  let revision: number | undefined

  if (Array.isArray(parsed)) {
    rawTasks = parsed
  }
  else if (isObject(parsed)) {
    if (typeof parsed.revision === 'number' && Number.isInteger(parsed.revision) && parsed.revision >= 0) {
      revision = parsed.revision
    }
    if (Array.isArray(parsed.tasks)) {
      rawTasks = parsed.tasks
      if (isObject(parsed.project)) {
        projectObj = parsed.project
      }
      else {
        projectObj = {
          name: parsed.projectName ?? parsed.name,
          path: parsed.workingDir ?? parsed.path,
          type: parsed.type,
        }
      }
    }
    else if (Array.isArray(parsed.projects) && parsed.projects.length > 0 && isObject(parsed.projects[0])) {
      const first = parsed.projects[0]
      projectObj = isObject(first.project) ? first.project : first
      rawTasks = Array.isArray(first.tasks) ? first.tasks : []
    }
    else if (typeof parsed.command === 'string') {
      rawTasks = [parsed]
    }
    else {
      throw new Error('JSON 顶层缺少 tasks 数组')
    }
  }
  else {
    throw new Error('JSON 根节点必须是对象或数组')
  }

  const tasks: QuickBashTask[] = []
  const issues: ValidationIssue[] = []
  rawTasks.forEach((item, idx) => {
    const normalized = normalizeTask(item, idx)
    if (normalized) {
      tasks.push(normalized)
    }
    else {
      issues.push({
        level: 'warn',
        path: `tasks[${idx}]`,
        message: '跳过无效任务项（缺少 command 字段）',
      })
    }
  })

  if (tasks.length === 0) {
    issues.push({
      level: 'error',
      path: 'tasks',
      message: '没有解析出任何可执行任务',
    })
  }

  const projectName = typeof projectObj.name === 'string' && projectObj.name.trim()
    ? projectObj.name.trim()
    : fallbackName || basenameOf(fallbackCwd) || 'project'

  const project: QuickBashProject = {
    name: projectName,
    path: typeof projectObj.path === 'string' && projectObj.path.trim() ? projectObj.path.trim() : fallbackCwd,
    ...(typeof projectObj.type === 'string' && projectObj.type.trim() ? { type: projectObj.type.trim() } : {}),
    ...(typeof projectObj.group === 'string' && projectObj.group.trim() ? { group: projectObj.group.trim() } : {}),
    ...(Array.isArray(projectObj.tags)
      ? { tags: projectObj.tags.map(t => String(t).trim()).filter(Boolean) }
      : {}),
    ...(isObject(projectObj.techStack)
      ? { techStack: projectObj.techStack as Record<string, string[]> }
      : {}),
  }

  const document: QuickBashDocument = {
    schemaVersion: 2,
    ...(revision !== undefined ? { revision } : {}),
    project,
    tasks,
  }

  return { document, issues }
}

export function basenameOf(dirPath: string): string {
  const cleaned = dirPath.replace(/[\\/]+$/u, '')
  const parts = cleaned.split(/[\\/]/u).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

export function inferTaskFromCommand(rawCommand: string): {
  name: string
  stage: TaskStage
  command: string
  description: string
} {
  const rawLines = rawCommand.split(/\r?\n/u)
  const mergedLines: string[] = []
  let buffer = ''
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('::') || /^rem\s/i.test(trimmed)) {
      continue
    }
    const continues = /(?:\\|\^|`)\s*$/.test(trimmed)
    const piece = continues ? trimmed.replace(/(?:\\|\^|`)\s*$/, '').trim() : trimmed
    buffer = buffer ? `${buffer} ${piece}` : piece
    if (!continues) {
      mergedLines.push(buffer)
      buffer = ''
    }
  }
  if (buffer) mergedLines.push(buffer)
  const command = mergedLines.join(' && ').trim()
  const lower = command.toLowerCase()

  let stage: TaskStage = normalizeStage(undefined, command, '')
  let name = ''

  if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?dev\b/.test(lower)) {
    name = '启动开发服务'
    stage = 'dev'
  }
  else if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?build\b/.test(lower)) {
    name = '构建生产包'
    stage = 'build'
  }
  else if (/^(pnpm|npm|yarn|bun)\s+(i|install|ci)\b/.test(lower)) {
    name = '安装前端依赖'
    stage = 'install'
  }
  else if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?test\b/.test(lower)) {
    name = '运行测试'
    stage = 'test'
  }
  else if (/^uv\s+sync\b/.test(lower)) {
    name = '同步 Python 依赖'
    stage = 'install'
  }
  else if (/^uv\s+run\b/.test(lower)) {
    name = '运行 Python 服务'
    stage = 'run'
  }
  else if (/^cargo\s+run\b/.test(lower)) {
    name = '运行 Rust 程序'
    stage = 'dev'
  }
  else if (/^cargo\s+build\b/.test(lower)) {
    name = '构建 Rust 程序'
    stage = 'build'
  }
  else if (/^cargo\s+test\b/.test(lower)) {
    name = '运行 Rust 测试'
    stage = 'test'
  }
  else if (/^go\s+run\b/.test(lower)) {
    name = '运行 Go 服务'
    stage = 'dev'
  }
  else if (/^docker\s+compose\s+up\b/.test(lower)) {
    name = '启动 Docker 服务'
    stage = 'run'
  }
  else if (/^docker\s+compose\s+down\b/.test(lower)) {
    name = '停止 Docker 服务'
    stage = 'tool'
  }
  else {
    const snippet = command.length > 28 ? `${command.slice(0, 28)}...` : command
    name = snippet || '自定义命令'
  }

  return {
    name,
    stage,
    command,
    description: `从对话快捷添加: ${command.length > 80 ? `${command.slice(0, 80)}...` : command}`,
  }
}

export function buildTerminalCommand(task: QuickBashTask, shellName = ''): string {
  const isPwsh = /pwsh|powershell/i.test(shellName)
  const isCmd = /cmd\.exe|^cmd$/i.test(shellName)
  const parts: string[] = []

  if (task.workingDir && task.workingDir.trim()) {
    const dir = task.workingDir.trim()
    if (isPwsh) {
      parts.push(`Set-Location -LiteralPath '${dir.replace(/'/g, "''")}'`)
    }
    else if (isCmd) {
      parts.push(`cd /d "${dir.replace(/"/g, '\\"')}"`)
    }
    else {
      parts.push(`cd "${dir.replace(/"/g, '\\"')}"`)
    }
  }

  if (task.env && Object.keys(task.env).length > 0) {
    for (const [k, v] of Object.entries(task.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue
      if (isPwsh) {
        parts.push(`$env:${k}='${v.replace(/'/g, "''")}'`)
      }
      else if (isCmd) {
        parts.push(`set "${k}=${v}"`)
      }
      else {
        parts.push(`export ${k}="${v.replace(/"/g, '\\"')}"`)
      }
    }
  }

  const argSuffix = task.args && task.args.length > 0
    ? ' ' + task.args.map(a => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ')
    : ''
  parts.push(`${task.command}${argSuffix}`)

  if (isPwsh) return parts.join('; ')
  return parts.join(' && ')
}

function platformCommandRules(platform: string): string {
  if (platform === 'win32') {
    return [
      '## 命令规则（Windows）',
      '1. 所有命令必须能在 Windows 终端直接执行：Gradle 用 gradlew.bat，Maven Wrapper 用 mvnw.cmd。',
      '2. 禁止 POSIX 专用语法：环境变量放到 env 字段，不用 export X=1。',
      '3. Node 项目看锁文件选择包管理器（pnpm-lock.yaml -> pnpm，yarn.lock -> yarn，bun.lock -> bun，其余 npm），以 package.json 的 scripts 为准。',
      '4. Python 项目有 uv.lock 时优先 uv sync / uv run，否则用 .venv 或 python。',
      '5. 必须检查根目录和一级子目录下的 *.bat / *.cmd / *.ps1 脚本，日常双击启动/打包脚本保留为独立任务。',
    ].join('\n')
  }
  return [
    '## 命令规则（POSIX / macOS / Linux）',
    '1. 所有命令必须能在 zsh/bash 直接执行：Gradle 用 ./gradlew，Maven Wrapper 用 ./mvnw。',
    '2. 环境变量放到 env 字段。',
    '3. Node 项目看锁文件选择包管理器（pnpm/yarn/bun/npm），以 package.json 的 scripts 为准。',
    '4. Python 项目有 uv.lock 时优先 uv sync / uv run，否则用 python3 / .venv。',
    '5. 必须检查根目录和一级子目录下的 *.sh / *.command 脚本，常用入口脚本保留为独立任务。',
  ].join('\n')
}

const QUICKBASH_SPEC_BLOCK = `## QuickBash v2 JSON 规范（严格遵守）
\`\`\`json
{
  "schemaVersion": 2,
  "revision": 1,
  "project": {
    "name": "项目显示名",
    "type": "react|vue|vite|next|node|python|uv|go|rust|tauri|java-maven|java-gradle|dotnet|docker|flutter|custom",
    "path": "项目根目录绝对路径",
    "techStack": {
      "frontend": ["React"],
      "backend": ["FastAPI"],
      "build": ["Vite", "pnpm"]
    }
  },
  "tasks": [
    {
      "name": "安装依赖",
      "stage": "install",
      "description": "首次拉取项目或依赖变更时执行",
      "command": "pnpm install",
      "auto": false
    },
    {
      "name": "启动开发服务",
      "stage": "dev",
      "description": "启动本地热重载开发服务",
      "command": "pnpm dev",
      "workingDir": "",
      "env": {},
      "openUrl": "http://localhost:5173",
      "port": 5173,
      "auto": true
    }
  ]
}
\`\`\`

字段要求：
- stage 只能取 install | dev | build | run | test | tool。
- description 必填一句话中文说明，清晰交代用途。
- command 必须是此刻就能直接执行的完整命令，不能留占位符。
- tasks 按执行顺序排列（install -> dev/run -> build -> test -> tool），通常 2-8 个核心任务，不要编造不存在的命令。`

export function buildScanPrompt(cwd: string, platform: string): string {
  const isWin = platform === 'win32'
  const targetRel = isWin ? '.quickbash\\update.json' : '.quickbash/update.json'
  return [
    '# 任务：扫描当前项目命令并生成 QuickBash 兼容配置',
    `当前项目根目录：${cwd}`,
    '',
    '请先实际读取当前项目的文件（如 package.json、锁文件、pyproject.toml、Cargo.toml、go.mod、pom.xml、docker-compose.yml、README.md，以及根目录和一级子目录下的脚本文件），不要凭目录名猜测。',
    '',
    QUICKBASH_SPEC_BLOCK,
    '',
    platformCommandRules(platform),
    '',
    '## 执行要求',
    '1. 确保创建目录 .quickbash（若无 .quickbash/.gitignore，一并写入 "*\\n!.gitignore\\n"）。',
    '2. 将生成的标准 JSON（顶层带 "schemaVersion": 2 与 "revision": 1）直接写入项目内的 ' + targetRel + '。',
    '3. 写入完成后，在回复末尾再输出一个完整的 ```json 代码块，方便右侧运行卡片即时校验与刷新。',
    '4. 本次为后台静默扫描，请勿调用 ask_user_question 或 render_a2ui 询问用户，直接完成读取与写入。',
  ].join('\n')
}

export function buildUpdatePrompt(cwd: string, platform: string, currentDoc: QuickBashDocument): string {
  const isWin = platform === 'win32'
  const targetRel = isWin ? '.quickbash\\update.json' : '.quickbash/update.json'
  const backupRel = isWin ? '.quickbash\\backup\\update-<时间戳>.json' : '.quickbash/backup/update-<时间戳>.json'
  const nextRevision = (typeof currentDoc.revision === 'number' && currentDoc.revision > 0 ? currentDoc.revision : 1) + 1
  return [
    '# 任务：重新扫描当前项目并更新 QuickBash 任务配置',
    `当前项目根目录：${cwd}`,
    `当前配置版本 revision=${currentDoc.revision ?? 1}，本次更新请将顶层 revision 设为 ${nextRevision}。`,
    '',
    '请重新实测当前项目的真实文件（package.json scripts、锁文件、后端/构建配置、根目录与一级子目录脚本），对照下方现有基线：',
    '- 修正已变更或失效的命令；',
    '- 补充新增的常用开发/构建/测试/脚本任务；',
    '- 保留用户手动添加且仍然有效的任务。',
    '',
    QUICKBASH_SPEC_BLOCK,
    '',
    platformCommandRules(platform),
    '',
    '## 执行要求',
    `1. 覆盖前先将旧的 ${targetRel} 备份到 ${backupRel}。`,
    '2. 将更新后的完整 JSON（revision=' + String(nextRevision) + '）写入 ' + targetRel + '。',
    '3. 写入完成后，简述变更点，并在回复末尾输出完整的 ```json 代码块。',
    '4. 本次为后台静默更新，请勿调用 ask_user_question 或 render_a2ui 询问用户，直接完成读取与写入。',
    '',
    '## 当前任务基线',
    '```json',
    JSON.stringify(currentDoc, null, 2),
    '```',
  ].join('\n')
}

export function buildFixPrompt(rawJson: string, issues: ValidationIssue[]): string {
  const issueLines = issues.map(i => `- [${i.level}] ${i.path}: ${i.message}`).join('\n')
  return [
    '# 任务：修正 QuickBash 导入 JSON 格式问题',
    '刚才生成的 JSON 存在以下问题，请修正后重新写入 .quickbash/update.json 并输出完整 ```json 代码块：',
    issueLines || '- JSON 无法解析',
    '',
    '## 原内容',
    '```json',
    rawJson.trim(),
    '```',
  ].join('\n')
}
