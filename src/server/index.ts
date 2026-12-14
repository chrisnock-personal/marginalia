import express from 'express'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HttpError, loadConfig, TokenState, type ServerConfig } from './config'
import { createApiRouter } from './routes'

function secretMatches(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

// #18: the API answers on a loopback port, so a request is only legitimate
// when its Host is a local name. A foreign Host means DNS rebinding or a
// misconfigured proxy in front, and is refused.
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

function localHost(host: string | undefined): boolean {
  return LOCAL_HOSTS.has(String(host ?? '').replace(/:\d+$/, ''))
}

function cookieValue(cookieHeader: string | undefined, name: string): string {
  const row = String(cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  return row ? row.slice(name.length + 1) : ''
}

export function createServer(overrides: Partial<ServerConfig> = {}): {
  app: express.Express
  config: ServerConfig
  tokens: TokenState
} {
  const config: ServerConfig = { ...loadConfig(), ...overrides }
  const tokens = new TokenState(config.initialToken, config.initialLogin)
  const app = express()
  app.use(express.json({ limit: '5mb' }))

  // #18: refuse API requests that did not come in on a local host name,
  // which also closes DNS rebinding against the loopback port.
  app.use('/api', (req, res, next) => {
    if (!localHost(req.headers.host)) {
      res.status(403).json({ error: 'The local API only accepts local host names' })
      return
    }
    next()
  })

  if (config.apiSecret) {
    app.use('/api', (req, res, next) => {
      const querySecret = req.query.secret
      const supplied =
        req.header('x-marginalia-api-secret') ??
        (typeof querySecret === 'string' ? querySecret : '')
      if (!secretMatches(supplied, config.apiSecret)) {
        res.status(401).json({ error: 'Invalid API secret' })
        return
      }
      next()
    })
  } else {
    // #18: with no configured secret, the API used to answer anything on
    // the loopback port, so any website the user visits could drive it
    // from the browser. Require a per-launch same-origin session cookie
    // instead: browsers attach it only to same-site requests, so the web
    // client keeps working and cross-site requests are refused. Set
    // MARGINALIA_API_SECRET for scripts and headless use.
    const webSecret = randomBytes(32).toString('hex')
    console.warn(
      '[marginalia] No MARGINALIA_API_SECRET set: /api requires the local browser session cookie. ' +
        'Set MARGINALIA_API_SECRET for scripts or headless clients.',
    )
    app.use((req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) return next()
      res.setHeader('Set-Cookie', `marginalia_web=${webSecret}; HttpOnly; SameSite=Strict; Path=/`)
      next()
    })
    app.use('/api', (req, res, next) => {
      // Two requests reach the API without the cookie. The GitHub callback is
      // a cross-site redirect, so the browser drops the SameSite=Strict cookie;
      // the route itself consumes a single-use OAuth state. A same-origin
      // browser request comes from Marginalia's own page: in `npm run dev`
      // Vite serves the page and proxies /api, so the page never gets the
      // cookie. Browsers send Sec-Fetch-Site: same-origin only for the page's
      // own origin, which a cross-site page cannot forge; the Host check above
      // still applies to both.
      if (req.method === 'GET' && /^\/auth\/github\/callback\/?$/.test(req.path)) return next()
      if (req.headers['sec-fetch-site'] === 'same-origin') return next()
      if (!secretMatches(cookieValue(req.headers.cookie, 'marginalia_web'), webSecret)) {
        res.status(401).json({ error: 'Local browser session required. Set MARGINALIA_API_SECRET for programmatic access.' })
        return
      }
      next()
    })
  }
  app.use('/api', createApiRouter(config, tokens))

  const clientDir = resolve(config.clientDir ?? resolve(process.cwd(), 'dist/client'))
  if (existsSync(clientDir)) {
    app.use(express.static(clientDir))
    app.get('/{*path}', (_req, res) => res.sendFile(join(clientDir, 'index.html')))
  }

  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error)
    const err = error as Error & { status?: number }
    const status = error instanceof HttpError ? error.status : (err.status ?? 500)
    if (status >= 500) console.error(error)
    res.status(status).json({ error: err.message || 'Internal server error' })
  })

  return { app, config, tokens }
}
