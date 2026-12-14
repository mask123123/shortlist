import { serve } from '../adapter.mjs'

// Only this fixture accepts the OS-assigned ephemeral port of the isolated test service.
await serve({ port: Number(process.env.TEST_PORT), token: process.env.SHORTLIST_MCP_TOKEN })
