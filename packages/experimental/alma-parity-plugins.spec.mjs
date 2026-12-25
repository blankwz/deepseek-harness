import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { A2APeerStore, buildLocalAgentCard } from './a2a/src/client.js'
import { BudgetGuardStore, compressCliOutput } from './budget-guard/src/engine.js'
import { probeChromeRelay } from './chrome-relay/src/relay.js'
import { DeployStudioStore } from './deploy-studio/src/deployer.js'
import { FleetSwarmStore } from './fleet-swarm/src/coordinator.js'
import { MediaStudioStore } from './media-studio/src/studio.js'
import { PromptsPeopleStore } from './prompts-people/src/store.js'
import { RagKnowledgeStore } from './rag-knowledge/src/store.js'
import { SecretsHooksStore } from './secrets-hooks/src/vault.js'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-alma-plugins-'))

test('budget-guard: policy, circuit breaker trip/reset, and RTK compression', () => {
  const store = new BudgetGuardStore(path.join(tmpDir, 'budget.sqlite'))
  try {
    store.setPolicy('session:test', 1000, 0.05)
    const r1 = store.recordUsage({ scope: 'session:test', model: 'deepseek-chat', inputTokens: 600, outputTokens: 500, costUsd: 0.02 })
    assert.equal(r1.policy.tripped, true)
    assert.match(r1.policy.tripReason, /Token cap exceeded/)

    const r2 = store.resetBreaker('session:test')
    assert.equal(r2.policy.tripped, false)

    const noisy = Array.from({ length: 200 }, (_, i) => (i < 50 ? 'Compiling...' : `line-${i}`)).join('\n')
    const comp = compressCliOutput(noisy, 40)
    assert.ok(comp.savedTokens > 0)
    assert.ok(comp.compressed.includes('repeated 49 more time(s)'))
  } finally {
    store.close()
  }
})

test('media-studio: provider config, dryRun image generation, and asset annotation', async () => {
  const store = new MediaStudioStore(path.join(tmpDir, 'media.sqlite'), path.join(tmpDir, 'media-out'))
  try {
    store.configureProvider({ id: 'img-1', kind: 'image', baseUrl: 'https://api.example.com/v1', model: 'flux-pro', apiKeyEnv: 'TEST_MEDIA_KEY' })
    const preview = await store.generateImage({ prompt: 'minimalist architecture', providerId: 'img-1', dryRun: true })
    assert.equal(preview.dryRun, true)
    assert.equal(preview.endpoint, 'https://api.example.com/v1/images/generations')

    const dummyFile = path.join(tmpDir, 'sample.png')
    fs.writeFileSync(dummyFile, Buffer.from([137, 80, 78, 71]))
    const asset = store.registerAsset({ kind: 'image', prompt: 'sample', filePath: dummyFile })
    const ann = store.annotateAsset(asset.id, 'brighten highlights')
    assert.equal(ann.ok, true)
    assert.equal(ann.asset.annotations.length, 1)
  } finally {
    store.close()
  }
})

test('rag-knowledge: ingest text and hybrid BM25 + cosine RRF search', () => {
  const store = new RagKnowledgeStore(path.join(tmpDir, 'rag.sqlite'))
  try {
    const ing1 = store.ingestText({
      collection: 'arch',
      title: 'Cordis Guide',
      text: 'DSH uses Cordis microkernel plugins with hot-reloadable services and capability maps.',
    })
    const ing2 = store.ingestText({
      collection: 'arch',
      title: 'Cooking Notes',
      text: 'Boil water and add salt before cooking pasta.',
    })
    assert.equal(ing1.ok, true)
    assert.equal(ing2.ok, true)

    const res = store.search({ query: 'Cordis microkernel plugins capability', collection: 'arch', topK: 2 })
    assert.equal(res.count, 2)
    assert.equal(res.results[0].title, 'Cordis Guide')
  } finally {
    store.close()
  }
})

test('secrets-hooks: AES-256-GCM encryption, masked list, and hook dry-run', () => {
  const store = new SecretsHooksStore(path.join(tmpDir, 'vault.sqlite'), path.join(tmpDir, '.vault.key'))
  try {
    const saved = store.setSecret({ name: 'MY_API_TOKEN', value: 'sk-super-secret-value-9999', scope: 'global' })
    assert.equal(saved.ok, true)
    assert.ok(!saved.preview.includes('super-secret'))

    const listed = store.listSecrets()
    assert.equal(listed.count, 1)
    assert.equal(listed.secrets[0].name, 'MY_API_TOKEN')
    assert.equal(store.resolveSecretValue('MY_API_TOKEN'), 'sk-super-secret-value-9999')

    store.registerHook({ event: 'pre_tool', matcher: 'shell', actionType: 'log', actionTarget: 'audit.log' })
    const dry = store.dryRunHooks('pre_tool', 'shell_exec')
    assert.equal(dry.matchedCount, 1)
  } finally {
    store.close()
  }
})

test('chrome-relay: loopback probe returns structured response when port closed', async () => {
  const status = await probeChromeRelay(59998)
  assert.equal(status.connected, false)
  assert.match(status.endpoint, /127\.0\.0\.1:59998/)
})

test('fleet-swarm: multi-CLI digest, Swarm @mention board, and IM dry-run', async () => {
  const store = new FleetSwarmStore(path.join(tmpDir, 'fleet.sqlite'))
  try {
    store.upsertAgent({ agentRef: 'claude:w1', engine: 'claude', role: 'engineer', title: 'Fix API', state: 'needs_you', askDetail: 'Approve migration?' })
    store.upsertAgent({ agentRef: 'codex:w2', engine: 'codex', role: 'reviewer', title: 'Review PR', state: 'working' })
    const digest = store.getFleetDigest()
    assert.equal(digest.needsYouCount, 1)
    assert.equal(digest.workingCount, 1)

    const sw = store.createSwarm({ title: 'Release 1.0', goal: 'Ship cleanly', formation: 'pincer' })
    const p1 = store.postToSwarm({ swarmId: sw.swarmId, author: 'commander', text: '@codex please review #1 [done]' })
    assert.deepEqual(p1.mentions, ['codex'])
    assert.equal(p1.kind, 'done')

    const board = store.readSwarmBoard(sw.swarmId)
    assert.equal(board.count, 1)

    store.configureImChannel({ id: 'tg-me', platform: 'telegram', target: '12345', webhookOrTokenEnv: 'TG_BOT_TOKEN' })
    const drySend = await store.sendImMessage({ channelId: 'tg-me', message: 'Build green', dryRun: true })
    assert.equal(drySend.ok, true)
    assert.equal(drySend.dryRun, true)
  } finally {
    store.close()
  }
})

test('a2a: local Agent Card, peer storage, and JSON-RPC dry-run delegation', async () => {
  const card = buildLocalAgentCard({ url: 'http://127.0.0.1:8787' })
  assert.equal(card.protocolVersion, '0.2')
  const store = new A2APeerStore(path.join(tmpDir, 'a2a.sqlite'))
  try {
    const peer = store.savePeer({ name: 'PeerAgent', baseUrl: 'https://agent.example.com', card: { name: 'PeerAgent' } })
    assert.equal(peer.ok, true)
    const dry = await store.delegateTask({ peerId: peer.peerId, prompt: 'ping', dryRun: true })
    assert.equal(dry.ok, true)
    assert.equal(dry.rpcPayload.method, 'tasks/send')
  } finally {
    store.close()
  }
})

test('deploy-studio: inspect web project and create Cloudflare Pages deploy plan', () => {
  const webDir = path.join(tmpDir, 'sample-web')
  fs.mkdirSync(webDir, { recursive: true })
  fs.writeFileSync(path.join(webDir, 'index.html'), '<h1>Hello</h1>')
  const store = new DeployStudioStore(path.join(tmpDir, 'deploy.sqlite'))
  try {
    const plan = store.createDeployPlan({ projectDir: webDir, projectName: 'My Demo', provider: 'cloudflare-pages' })
    assert.equal(plan.ok, true)
    assert.equal(plan.inspection.hasIndexHtml, true)
    assert.match(plan.commandPreview, /wrangler pages deploy/)
    assert.equal(store.listDeployments().count, 1)
  } finally {
    store.close()
  }
})

test('prompts-people: Prompt App rendering, People graph, and Rearview closed-vocabulary ledger', () => {
  const store = new PromptsPeopleStore(path.join(tmpDir, 'pp.sqlite'))
  try {
    const p = store.savePrompt({ slug: 'code-review', title: 'Code Review', body: 'Review {{repo}} for {{focus}}' })
    assert.deepEqual(p.variables, ['repo', 'focus'])
    const rendered = store.renderPrompt('code-review', { repo: 'dsh', focus: 'security' })
    assert.equal(rendered.rendered, 'Review dsh for security')

    store.upsertPerson({ name: 'Alice', role: 'Tech Lead', org: 'Platform' })
    assert.equal(store.searchPeople('Platform').count, 1)

    const rv = store.recordRearview('turn>rag>secret_ignored_word>provider', 'ok')
    assert.equal(rv.ok, true)
    assert.equal(rv.chain, 'turn>rag>provider')
    assert.equal(store.showRearview().count, 1)
  } finally {
    store.close()
  }
})

test('capability-map catalog: 0 duplicates, 0 broken requires, 0 planned nodes, 0 emojis', async () => {
  const { CAPABILITY_CATALOG, CAPABILITY_DOMAINS } = await import('../client/ui-capability-map/lib/capability-catalog.js')
  const ids = new Set(CAPABILITY_CATALOG.map((n) => n.id))
  const domains = new Set(CAPABILITY_DOMAINS.map((d) => d.id))
  assert.equal(ids.size, CAPABILITY_CATALOG.length, 'Duplicate capability node ids detected')
  for (const node of CAPABILITY_CATALOG) {
    assert.ok(domains.has(node.domainId), `Unknown domainId on ${node.id}`)
    assert.notEqual(node.origin, 'planned', `Node ${node.id} is still marked planned`)
    for (const req of node.requires || []) {
      assert.ok(ids.has(req), `Broken prerequisite edge ${node.id} -> ${req}`)
    }
    const text = `${node.titleZh} ${node.titleEn} ${node.summaryZh} ${node.summaryEn}`
    assert.equal(/\p{Extended_Pictographic}/u.test(text), false, `Emoji found in capability node ${node.id}`)
  }
})

test('cross-plugin secrets fallback: media-studio and fleet-swarm resolve credentials from AES-256 Vault', async () => {
  const vaultDb = path.join(tmpDir, 'shared-vault.sqlite')
  const vaultKey = path.join(tmpDir, '.shared-vault.key')
  const vault = new SecretsHooksStore(vaultDb, vaultKey)
  try {
    vault.setSecret({ name: 'VAULT_ONLY_IMG_KEY', value: 'sk-from-vault-1234', scope: 'global' })
    vault.setSecret({ name: 'VAULT_ONLY_TG_TOKEN', value: 'bot-token-from-vault', scope: 'global' })
  } finally {
    vault.close()
  }

  const media = new MediaStudioStore(path.join(tmpDir, 'media-fb.sqlite'), path.join(tmpDir, 'media-fb-out'))
  media.vaultOptions = { dbPath: vaultDb, keyPath: vaultKey }
  const fleet = new FleetSwarmStore(path.join(tmpDir, 'fleet-fb.sqlite'))
  fleet.vaultOptions = { dbPath: vaultDb, keyPath: vaultKey }
  try {
    media.configureProvider({ id: 'v-img', kind: 'image', baseUrl: 'https://api.example.com/v1', model: 'flux', apiKeyEnv: 'VAULT_ONLY_IMG_KEY' })
    const preview = await media.generateImage({ prompt: 'test', providerId: 'v-img', dryRun: true })
    assert.equal(preview.hasApiKey, true)

    fleet.configureImChannel({ id: 'v-tg', platform: 'telegram', target: '999', webhookOrTokenEnv: 'VAULT_ONLY_TG_TOKEN' })
    const dryIm = await fleet.sendImMessage({ channelId: 'v-tg', message: 'hello', dryRun: true })
    assert.equal(dryIm.hasCredential, true)
  } finally {
    media.close()
    fleet.close()
  }
})
