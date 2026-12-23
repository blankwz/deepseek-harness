import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const profileDir = join(homedir(), '.dsh', 'profiles', 'web')
const pkgPath = join(profileDir, 'package.json')
const lockPath = join(profileDir, 'package.json.lock')

if (existsSync(lockPath)) {
  rmSync(lockPath, { force: true })
}

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
pkg.dependencies = pkg.dependencies || {}
pkg.dsh = pkg.dsh || {}
pkg.dsh.profile = pkg.dsh.profile || {}
const currentBundles = Array.isArray(pkg.dsh.profile.bundles) ? [...pkg.dsh.profile.bundles] : ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']

const recommended = [
  '@deepseek-ai/dsh-timeline',
  '@deepseek-ai/dsh-session-auto-resume',
  '@deepseek-ai/dsh-experimental-session-search',
  '@deepseek-ai/dsh-experimental-tool-worktree',
  '@deepseek-ai/dsh-task-ledger',
]

for (const name of recommended) {
  if (!currentBundles.includes(name)) currentBundles.push(name)
}
pkg.dsh.profile.bundles = currentBundles

// Ensure junction symlink for @deepseek-ai/dsh-task-ledger inside profile node_modules
const ledgerSrc = resolve('packages/experimental/task-ledger')
const scopeDir = join(profileDir, 'node_modules', '@deepseek-ai')
const ledgerLink = join(scopeDir, 'dsh-task-ledger')
mkdirSync(scopeDir, { recursive: true })
if (existsSync(ledgerLink)) {
  rmSync(ledgerLink, { recursive: true, force: true })
}
symlinkSync(ledgerSrc, ledgerLink, 'junction')

// Also link the official optional bundles cleanly if not already present in DSH root
pkg.dependencies['@deepseek-ai/dsh-task-ledger'] = `link:${ledgerSrc.replace(/\\/g, '/')}`
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')

console.log(JSON.stringify({ ok: true, profileDir, bundles: pkg.dsh.profile.bundles, ledgerLink }, null, 2))
