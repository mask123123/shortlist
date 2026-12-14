import { request } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

export function configuration(env) {
  const port = env.SHORTLIST_MCP_PORT ?? '18379'
  if (!['18379', '18377'].includes(port)) throw Error('只支持本机的 18379 或 18377 端口。')
  const token = env.SHORTLIST_MCP_TOKEN
  if (!/^slm_[A-Za-z0-9_-]{43}$/.test(token ?? ''))
    throw Error('请在 Shortlist 设置中授权并配置 SHORTLIST_MCP_TOKEN。')
  return { port: Number(port), token }
}

// No URL, HTTP method, request path, account identifier or credential is supplied by the model.
export function invoke({ port, token }, payload) {
  const body = JSON.stringify(payload)
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(Error('本机 Shortlist 暂时不可用，未自动重试。'))
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/api/v1/integrations/mcp/call',
        method: 'POST',
        agent: false,
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (response) => {
        const status = response.statusCode
        if (status !== 200) {
          response.resume()
          const message = {
            401: '授权已撤销、已过期或无效。请在 Shortlist 中重新授权。',
            403: '当前连接未获此项权限。',
            404: '未找到项目或连接接口。',
            422: '请检查请求中的项目标识、标题或日期。',
          }[status]
          return reject(Error(message || '本机 Shortlist 返回异常，未自动重试。'))
        }
        const chunks = []
        let size = 0
        response.on('data', (bytes) => {
          size += bytes.length
          if (size > 256 * 1024) response.destroy()
          else chunks.push(bytes)
        })
        response.on('aborted', unavailable)
        response.on('error', unavailable)
        response.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            unavailable()
          }
        })
      },
    )
    req.on('error', unavailable)
    req.end(body)
  })
}

export async function serve(config) {
  // Discover permissions only. No student content is requested until a tool is called.
  const permissions = await invoke(config, { action: 'capabilities' })
  const server = new McpServer({ name: 'shortlist', version: '0.1.0' })
  const tool = (action, description, schema = {}, write = false) => {
    server.registerTool(
      action,
      {
        description,
        inputSchema: z.strictObject(schema),
        annotations: {
          readOnlyHint: !write,
          destructiveHint: false,
          idempotentHint: action !== 'create_task',
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const result = await invoke(config, { ...args, action })
          return { content: [{ type: 'text', text: JSON.stringify(result) }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text', text: error.message }] }
        }
      },
    )
  }
  tool('search_programs', '在本机申请目录搜索院校、专业英文名或项目标识，返回最多 12 条摘要。', {
    query: z.string().trim().min(1).max(80),
  })
  tool('summary', '查看已收藏项目数和未完成待办数。')
  tool('list_favorites', '列出当前授权用户收藏的项目摘要。')
  if (permissions.favorite_write === true)
    tool(
      'add_favorite',
      '经用户要求，在 Shortlist 中收藏一个已知项目。',
      {
        slug: z.string().regex(/^[a-zA-Z0-9_-]{1,255}$/),
      },
      true,
    )
  if (permissions.task_write === true)
    tool(
      'create_task',
      '经用户要求，新增一条本机待办。重复调用会重复创建。',
      {
        title: z.string().trim().min(1).max(160),
        due_date: z.iso.date().optional(),
      },
      true,
    )
  await server.connect(new StdioServerTransport())
}
