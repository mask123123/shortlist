import { configuration, serve } from './adapter.mjs'

try {
  const config = configuration(process.env)
  delete process.env.SHORTLIST_MCP_TOKEN
  await serve(config)
} catch (error) {
  // Keep stdout strictly reserved for the MCP transport.
  console.error('Shortlist MCP · ' + error.message)
  process.exitCode = 1
}
