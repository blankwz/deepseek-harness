import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeDingTalkSignature,
  computeFeishuCallbackSignature,
  handleTaskBoardHttpRequest,
  TaskBoardStore,
} from '../src/index.ts'

function createTempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-action-cards-'))
  const dbPath = join(dir, 'task-board.sqlite')
  const store = new TaskBoardStore(dbPath)
  return {
    dir,
    store,
    cleanup() {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

async function startTestServer(store: TaskBoardStore): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    void handleTaskBoardHttpRequest(store, req, res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return { server, baseUrl: `http://127.0.0.1:${port}` }
}

describe('Action Required / Decision Inbox (action_cards)', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      if (fn) await fn()
    }
  })

  it('supports all 4 card kinds and validates multi_select bounds', () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)

    // 1. approval (defaults to approve/reject options)
    const approval = env.store.createActionCard({
      kind: 'approval',
      title: 'Deploy v2.0 to production',
      prompt: 'All smoke tests passed.',
    })
    expect(approval.id).toBe('A-001')
    expect(approval.options.map(o => o.id)).toEqual(['approve', 'reject'])

    // 2. single_select
    const single = env.store.createActionCard({
      kind: 'single_select',
      title: 'Choose database migration strategy',
      options: [
        { id: 'online', label: 'Online zero-downtime', recommended: true },
        { id: 'offline', label: 'Maintenance window' },
      ],
    })
    const singleRes = env.store.respondActionCard(single.id, {
      selectedOptions: ['online'],
      answeredBy: 'kanban_ui',
    })
    expect(singleRes.card.status).toBe('answered')
    expect(singleRes.card.selectedOptions).toEqual(['online'])

    // 3. multi_select with minSelect / maxSelect enforcement
    const multi = env.store.createActionCard({
      kind: 'multi_select',
      title: 'Select rollout regions',
      options: [
        { id: 'us', label: 'US' },
        { id: 'eu', label: 'EU' },
        { id: 'ap', label: 'AP' },
      ],
      minSelect: 2,
      maxSelect: 2,
    })
    expect(() => env.store.respondActionCard(multi.id, { selectedOptions: ['us'] })).toThrow(/at least 2/i)
    expect(() => env.store.respondActionCard(multi.id, { selectedOptions: ['us', 'eu', 'ap'] })).toThrow(/at most 2/i)
    const multiRes = env.store.respondActionCard(multi.id, {
      selectedOptions: ['us', 'ap'],
      customNote: 'Start with US + AP',
      answeredBy: 'im_feishu',
    })
    expect(multiRes.card.selectedOptions).toEqual(['us', 'ap'])
    expect(multiRes.card.customNote).toBe('Start with US + AP')

    // 4. confirm_input
    const confirm = env.store.createActionCard({
      kind: 'confirm_input',
      title: 'Provide release tag name',
      allowCustomInput: true,
    })
    const confirmRes = env.store.respondActionCard(confirm.id, {
      selectedOptions: ['confirm'],
      customNote: 'v2.4.0-rc1',
      answeredBy: 'kanban_ui',
    })
    expect(confirmRes.card.status).toBe('answered')
    expect(confirmRes.card.customNote).toBe('v2.4.0-rc1')
  })

  it('enforces atomic First-Win deduplication (409 ACTION_ALREADY_RESOLVED) across IM callback & Web UI', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    const settings = env.store.getSettings()
    const card = env.store.createActionCard({
      kind: 'approval',
      title: 'Approve hotfix merge',
    })

    // Reject unauthorized IM callback
    const unauth = await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actionId: card.id, optionId: 'approve' }),
    })
    expect(unauth.status).toBe(401)

    // Channel 1 (Feishu IM) wins the race
    const winRes = await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-task-board-secret': settings.webhookSecret,
      },
      body: JSON.stringify({ actionId: card.id, optionId: 'approve', note: 'Approved on phone' }),
    })
    expect(winRes.status).toBe(200)
    const winBody = await winRes.json()
    expect(winBody.card.status).toBe('answered')
    expect(winBody.card.answeredBy).toBe('im_feishu')

    // Channel 2 (Web UI) attempts to respond afterwards -> 409 ACTION_ALREADY_RESOLVED
    const loseRes = await fetch(`${baseUrl}/api/task-board/actions/${card.id}/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selectedOptions: ['reject'], answeredBy: 'kanban_ui' }),
    })
    expect(loseRes.status).toBe(409)
    const loseBody = await loseRes.json()
    expect(loseBody.code).toBe('ACTION_ALREADY_RESOLVED')
    expect(loseBody.details.resolvedBy).toBe('im_feishu')
  })

  it('auto-spawns action cards on review/failed and drives task state transitions + chaining', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    const proj = env.store.ensureGlobalProject()
    const reviewTask = env.store.createTask({
      projectId: proj.id,
      title: 'Implement OAuth PKCE',
      requiresReview: true,
      nextTaskTemplate: { title: 'Write OAuth integration tests' },
    })

    // Completing a review-gated task via HTTP auto-spawns an approval action card
    const compRes = await fetch(`${baseUrl}/api/task-board/tasks/${reviewTask.id}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'complete', summary: 'PKCE implemented' }),
    })
    expect(compRes.status).toBe(200)

    const listRes = await fetch(`${baseUrl}/api/task-board/actions?taskId=${reviewTask.id}&status=pending`)
    const listBody = await listRes.json()
    expect(listBody.items.length).toBe(1)
    const actionId = listBody.items[0].id as string

    // Approving the card moves task to done and triggers Task Chaining
    const approveRes = await fetch(`${baseUrl}/api/task-board/actions/${actionId}/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selectedOptions: ['approve'], customNote: 'LGTM' }),
    })
    expect(approveRes.status).toBe(200)
    const approveBody = await approveRes.json()
    expect(approveBody.task.status).toBe('done')
    expect(approveBody.chainedTask?.title).toBe('Write OAuth integration tests')

    // Failing a task with maxRetries=0 auto-spawns recovery single_select card; choosing retry resets to todo
    const failTask = env.store.createTask({
      projectId: proj.id,
      title: 'Flaky migration',
      maxRetries: 0,
    })
    await fetch(`${baseUrl}/api/task-board/tasks/${failTask.id}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'fail', error: 'Connection reset' }),
    })
    const failCards = env.store.listActionCards({ taskId: failTask.id, status: 'pending' })
    expect(failCards.length).toBe(1)
    const retryRes = env.store.respondActionCard(failCards[0]!.id, {
      selectedOptions: ['retry'],
      answeredBy: 'kanban_ui',
    })
    expect(retryRes.task?.status).toBe('todo')
    expect(retryRes.task?.retryCount).toBe(0)
  })

  it('exposes task_board_ask_human, task_board_action_list, and task_board_action_status over MCP', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    const token = env.store.getSettings().mcpToken
    const rpc = async (method: string, params?: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/task-board/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      return res.json()
    }

    const askRes = await rpc('tools/call', {
      name: 'task_board_ask_human',
      arguments: {
        kind: 'single_select',
        title: 'Pick cache backend',
        options: [
          { id: 'redis', label: 'Redis' },
          { id: 'sqlite', label: 'SQLite' },
        ],
      },
    })
    expect(askRes.result.isError).toBe(false)
    const created = JSON.parse(askRes.result.content[0].text)
    expect(created.id).toBe('A-001')

    const statusRes = await rpc('tools/call', {
      name: 'task_board_action_status',
      arguments: { action_id: created.id },
    })
    const fetched = JSON.parse(statusRes.result.content[0].text)
    expect(fetched.status).toBe('pending')

    const listRes = await rpc('tools/call', {
      name: 'task_board_action_list',
      arguments: { status: 'pending' },
    })
    const listed = JSON.parse(listRes.result.content[0].text)
    expect(listed.count).toBe(1)
  })

  it('fans out IM push to multiple targets and sends close receipt only to non-winning channels when enabled', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    // Mock multi-channel IM webhook receiver
    const received: Array<{ path: string; body: Record<string, unknown> }> = []
    const imServer = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : (c as Buffer))
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
      received.push({ path: req.url || '/', body: parsed })
      res.statusCode = 200
      res.end('{"ok":true}')
    })
    await new Promise<void>(resolve => imServer.listen(0, '127.0.0.1', () => resolve()))
    cleanups.push(() => new Promise<void>(r => imServer.close(() => r())))
    const imPort = (imServer.address() as { port: number }).port

    env.store.updateSettings({
      notifyOtherChannelsOnResolve: true,
      imOutboundTargets: [
        { id: 't-feishu', channel: 'feishu', label: 'Feishu Ops', url: `http://127.0.0.1:${imPort}/feishu`, enabled: true },
        { id: 't-dingtalk', channel: 'dingtalk', label: 'DingTalk Ops', url: `http://127.0.0.1:${imPort}/dingtalk`, enabled: true },
      ],
    })

    // 1. Create action card -> pushes to both Feishu and DingTalk
    const createRes = await fetch(`${baseUrl}/api/task-board/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'approval', title: 'Approve multi-channel release' }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()).card
    expect(created.imDeliveries).toHaveLength(2)
    expect(created.imDeliveries.every((d: { status: string }) => d.status === 'sent')).toBe(true)
    expect(received.map(r => r.path)).toEqual(['/feishu', '/dingtalk'])

    // 2. Feishu wins via IM callback -> skips Feishu, sends close receipt only to DingTalk
    const secret = env.store.getSettings().webhookSecret
    const resolveRes = await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-task-board-secret': secret },
      body: JSON.stringify({ actionId: created.id, optionId: 'approve', note: 'Ship it' }),
    })
    expect(resolveRes.status).toBe(200)
    const resolvedCard = (await resolveRes.json()).card
    expect(received).toHaveLength(3)
    expect(received[2]?.path).toBe('/dingtalk')
    const dingDelivery = resolvedCard.imDeliveries.find((d: { channel: string }) => d.channel === 'dingtalk')
    const feishuDelivery = resolvedCard.imDeliveries.find((d: { channel: string }) => d.channel === 'feishu')
    expect(dingDelivery?.status).toBe('notified_closed')
    expect(feishuDelivery?.status).toBe('sent')

    // 3. When notifyOtherChannelsOnResolve is disabled, no close receipt is sent
    env.store.updateSettings({ notifyOtherChannelsOnResolve: false })
    const beforeCount = received.length
    const c2Res = await fetch(`${baseUrl}/api/task-board/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'approval', title: 'Silent resolve test' }),
    })
    const c2 = (await c2Res.json()).card
    expect(received.length).toBe(beforeCount + 2)
    await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-task-board-secret': secret },
      body: JSON.stringify({ actionId: c2.id, optionId: 'approve' }),
    })
    expect(received.length).toBe(beforeCount + 2)
  })

  it('verifies native Feishu, DingTalk, and Telegram callback signatures and emits interactive outbound cards', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    const outbound: Array<{ url: string; body: Record<string, unknown> }> = []
    const imServer = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : (c as Buffer))
      outbound.push({
        url: req.url || '/',
        body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>,
      })
      res.statusCode = 200
      res.end('{"ok":true}')
    })
    await new Promise<void>(resolve => imServer.listen(0, '127.0.0.1', () => resolve()))
    cleanups.push(() => new Promise<void>(r => imServer.close(() => r())))
    const imPort = (imServer.address() as { port: number }).port

    env.store.updateSettings({
      imOutboundTargets: [
        { id: 'f1', channel: 'feishu', label: 'Feishu', url: `http://127.0.0.1:${imPort}/feishu`, enabled: true, signingSecret: 'feishu-sec' },
        { id: 'd1', channel: 'dingtalk', label: 'DingTalk', url: `http://127.0.0.1:${imPort}/dingtalk`, enabled: true, signingSecret: 'ding-sec' },
        { id: 'tg1', channel: 'telegram', label: 'TG', url: `http://127.0.0.1:${imPort}/tg`, enabled: true, signingSecret: 'tg-sec', chatId: '-100999' },
      ],
    })

    // 1. Outbound interactive card payloads
    const c1Res = await fetch(`${baseUrl}/api/task-board/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'approval', title: 'Signed card test' }),
    })
    const c1 = (await c1Res.json()).card
    expect(outbound).toHaveLength(3)
    expect(outbound[0]?.body.msg_type).toBe('interactive')
    expect(typeof outbound[0]?.body.sign).toBe('string')
    expect(outbound[1]?.url).toContain('timestamp=')
    expect(outbound[1]?.url).toContain('sign=')
    expect(outbound[1]?.body.msgtype).toBe('actionCard')
    expect(outbound[2]?.body.chat_id).toBe('-100999')
    expect(outbound[2]?.body.reply_markup).toBeDefined()

    // 2. Feishu url_verification challenge handshake
    const challengeRes = await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'url_verification', token: 'feishu-sec', challenge: 'chal-123' }),
    })
    expect(challengeRes.status).toBe(200)
    expect((await challengeRes.json()).challenge).toBe('chal-123')

    // 3. Feishu X-Lark-Signature + event.action.value
    const feishuRaw = JSON.stringify({
      event: { action: { value: { actionId: c1.id, optionId: 'approve' } } },
    })
    const feishuSig = computeFeishuCallbackSignature('1700000000', 'nonce-1', 'feishu-sec', feishuRaw)
    const feishuRes = await fetch(`${baseUrl}/api/task-board/im-callback/feishu`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-lark-request-timestamp': '1700000000',
        'x-lark-request-nonce': 'nonce-1',
        'x-lark-signature': feishuSig,
      },
      body: feishuRaw,
    })
    expect(feishuRes.status).toBe(200)
    const feishuBody = await feishuRes.json()
    expect(feishuBody.card.answeredBy).toBe('im_feishu')
    expect(feishuBody.toast?.type).toBe('success')

    // 4. DingTalk timestamp + sign HMAC verification
    const c2 = env.store.createActionCard({ kind: 'approval', title: 'DingTalk signed test' })
    const dingTs = String(Date.now())
    const dingSig = computeDingTalkSignature(dingTs, 'ding-sec')
    const dingRes = await fetch(`${baseUrl}/api/task-board/im-callback/dingtalk`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        timestamp: dingTs,
        sign: dingSig,
      },
      body: JSON.stringify({ actionId: c2.id, optionId: 'reject', note: 'Need tests' }),
    })
    expect(dingRes.status).toBe(200)
    expect((await dingRes.json()).card.answeredBy).toBe('im_dingtalk')

    // 5. Telegram X-Telegram-Bot-Api-Secret-Token + callback_query.data
    const c3 = env.store.createActionCard({ kind: 'approval', title: 'Telegram callback_query test' })
    const tgRes = await fetch(`${baseUrl}/api/task-board/im-callback/telegram`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': 'tg-sec',
      },
      body: JSON.stringify({
        callback_query: {
          id: 'cbq-1',
          from: { username: 'alice' },
          data: `tb:${c3.id}:approve`,
        },
      }),
    })
    expect(tgRes.status).toBe(200)
    const tgBody = await tgRes.json()
    expect(tgBody.card.answeredBy).toBe('im_telegram')
    expect(tgBody.card.selectedOptions).toEqual(['approve'])
    expect(tgBody.card.customNote).toContain('@alice')
  })

  it('auto-expires overdue action cards, notifies IM channels, and blocks late responses', async () => {
    const env = createTempStore()
    cleanups.push(env.cleanup)
    const { server, baseUrl } = await startTestServer(env.store)
    cleanups.push(() => new Promise<void>(r => server.close(() => r())))

    const received: Array<Record<string, unknown>> = []
    const imServer = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : (c as Buffer))
      received.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>)
      res.statusCode = 200
      res.end('{"ok":true}')
    })
    await new Promise<void>(resolve => imServer.listen(0, '127.0.0.1', () => resolve()))
    cleanups.push(() => new Promise<void>(r => imServer.close(() => r())))
    const imPort = (imServer.address() as { port: number }).port

    env.store.updateSettings({
      notifyOtherChannelsOnResolve: true,
      defaultActionTtlMinutes: 30,
      imOutboundTargets: [
        { id: 'w1', channel: 'webhook', label: 'OpsHook', url: `http://127.0.0.1:${imPort}/hook`, enabled: true },
      ],
    })

    const proj = env.store.ensureGlobalProject()
    const task = env.store.createTask({ projectId: proj.id, title: 'Expiring approval task' })

    // Default TTL auto-fills expiresAt
    const ttlCardRes = await fetch(`${baseUrl}/api/task-board/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, kind: 'approval', title: 'TTL auto-filled card' }),
    })
    const ttlCard = (await ttlCardRes.json()).card
    expect(ttlCard.expiresAt).not.toBe('')
    expect(received).toHaveLength(1)

    // Sweep with future timestamp -> expires card & sends expiry reminder to IM
    const futureIso = new Date(Date.now() + 60 * 60_000).toISOString()
    const sweepRes = await fetch(`${baseUrl}/api/task-board/actions/sweep-expired`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nowIso: futureIso }),
    })
    expect(sweepRes.status).toBe(200)
    const sweepBody = await sweepRes.json()
    expect(sweepBody.expiredCount).toBe(1)
    expect(sweepBody.expired[0].status).toBe('expired')
    expect(sweepBody.expired[0].imDeliveries[0].status).toBe('notified_expired')
    expect(received).toHaveLength(2)
    expect(received[1]?.event).toBe('action_card.expired')

    // Late response on expired card is rejected with 409 ACTION_ALREADY_RESOLVED
    const lateRes = await fetch(`${baseUrl}/api/task-board/actions/${ttlCard.id}/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selectedOptions: ['approve'] }),
    })
    expect(lateRes.status).toBe(409)
    expect((await lateRes.json()).code).toBe('ACTION_ALREADY_RESOLVED')

    // Even before sweep-expired runs, responding to an already-overdue pending card is blocked immediately
    const pastIso = new Date(Date.now() - 10_000).toISOString()
    const overdueCard = env.store.createActionCard({
      kind: 'approval',
      title: 'Already overdue before sweep',
      expiresAt: pastIso,
    })
    const immediateLateRes = await fetch(`${baseUrl}/api/task-board/actions/${overdueCard.id}/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selectedOptions: ['approve'] }),
    })
    expect(immediateLateRes.status).toBe(409)
    const immediateBody = await immediateLateRes.json()
    expect(immediateBody.code).toBe('ACTION_ALREADY_RESOLVED')
    expect(immediateBody.details.status).toBe('expired')
    expect(env.store.getActionCard(overdueCard.id).status).toBe('expired')
  })
})
