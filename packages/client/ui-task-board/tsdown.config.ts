import { clientBundle } from '../tsdown.client.ts'

export default clientBundle(import.meta.dirname, [
  'lib/types/index.js',
  'lib/types/store.js',
  'lib/types/types.js',
  'lib/types/auto-intake.js',
  'lib/types/im-outbound.js',
  'lib/types/im-callbacks.js',
  'lib/types/integrations.js',
  'lib/types/mcp-server.js',
  'lib/types/migrator.js',
])
