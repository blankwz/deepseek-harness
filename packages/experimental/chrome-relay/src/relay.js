/**
 * Chrome/Edge DevTools Protocol (CDP) Relay client.
 * Connects strictly to loopback (127.0.0.1 / localhost) debugging ports to inspect
 * and interact with the user's already-logged-in browser tabs.
 */
export const DEFAULT_CDP_PORT = 9222

function resolveEndpoint(port = DEFAULT_CDP_PORT) {
  const p = Math.max(1024, Math.min(65535, Number(port) || DEFAULT_CDP_PORT))
  return `http://127.0.0.1:${p}`
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...options, signal: controller.signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`)
    }
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function probeChromeRelay(port = DEFAULT_CDP_PORT) {
  const base = resolveEndpoint(port)
  try {
    const version = await fetchJsonWithTimeout(`${base}/json/version`)
    const targets = await fetchJsonWithTimeout(`${base}/json/list`)
    const pageTabs = Array.isArray(targets) ? targets.filter((t) => t.type === 'page') : []
    return {
      connected: true,
      endpoint: base,
      browser: version.Browser || 'unknown',
      protocolVersion: version['Protocol-Version'] || '',
      tabCount: pageTabs.length,
    }
  } catch (err) {
    return {
      connected: false,
      endpoint: base,
      error: err instanceof Error ? err.message : String(err),
      launchHint: `Start Chrome or Edge with --remote-debugging-port=${port} to enable Chrome Relay attachment.`,
    }
  }
}

export async function listChromeTabs(port = DEFAULT_CDP_PORT, filter = '') {
  const base = resolveEndpoint(port)
  try {
    const targets = await fetchJsonWithTimeout(`${base}/json/list`)
    const needle = String(filter || '').trim().toLowerCase()
    const tabs = (Array.isArray(targets) ? targets : [])
      .filter((t) => t.type === 'page')
      .filter((t) => {
        if (!needle) return true
        return String(t.title || '').toLowerCase().includes(needle) || String(t.url || '').toLowerCase().includes(needle)
      })
      .map((t) => ({
        id: t.id,
        title: t.title || '',
        url: t.url || '',
        wsDebuggerUrl: t.webSocketDebuggerUrl || '',
      }))
    return { connected: true, endpoint: base, count: tabs.length, tabs }
  } catch (err) {
    return {
      connected: false,
      endpoint: base,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function openChromeTab(url, port = DEFAULT_CDP_PORT) {
  const targetUrl = String(url || '').trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    return { ok: false, error: 'Only http:// and https:// URLs are permitted.' }
  }
  const base = resolveEndpoint(port)
  try {
    const tab = await fetchJsonWithTimeout(`${base}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' })
    return {
      ok: true,
      id: tab.id,
      title: tab.title || '',
      url: tab.url || targetUrl,
    }
  } catch (err) {
    return { ok: false, endpoint: base, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function activateChromeTab(tabId, port = DEFAULT_CDP_PORT) {
  const base = resolveEndpoint(port)
  try {
    const res = await fetch(`${base}/json/activate/${encodeURIComponent(tabId)}`)
    const text = await res.text()
    return { ok: res.ok, tabId, response: text }
  } catch (err) {
    return { ok: false, endpoint: base, error: err instanceof Error ? err.message : String(err) }
  }
}
