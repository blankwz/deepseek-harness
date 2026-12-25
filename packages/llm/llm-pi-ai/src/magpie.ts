/** Local Magpie gateway detection and placeholder API-key helpers. */

/** Non-empty placeholder key accepted by the local Magpie gateway when unauthenticated. */
export const MAGPIE_LOCAL_PLACEHOLDER_KEY = 'magpie-dsh'

/**
 * Determine whether `baseURL` targets a local Magpie HTTP gateway (`127.0.0.1` / `localhost` on port `3425`).
 * @param baseURL - Candidate provider base URL.
 * @returns `true` when `baseURL` points at the local Magpie gateway port.
 */
export function atMagpieGateway(baseURL: string | undefined): boolean {
  if (!baseURL) return false
  try {
    const parsed = new URL(baseURL.trim())
    if (parsed.port !== '3425') return false
    return parsed.hostname === '127.0.0.1'
      || parsed.hostname === 'localhost'
      || parsed.hostname === '::1'
      || parsed.hostname === '[::1]'
  }
  catch (_urlErr) {
    // Malformed baseURL is never a local Magpie gateway.
    return false
  }
}
