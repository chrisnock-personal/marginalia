// Stamp's review of #23: in web mode the session cookie broke two flows.
// `npm run dev` (Vite serves the page and proxies /api, so the page never gets
// the cookie), and web GitHub sign-in (GitHub's redirect back to the callback
// is cross-site, so the SameSite=Strict cookie is not sent). These tests cover
// both, and check that the gate still refuses everything else.
import assert from 'node:assert/strict'
import { get as httpGet, type Server } from 'node:http'
import { test } from 'node:test'
import { createServer } from './index'

async function listen(overrides: Parameters<typeof createServer>[0]): Promise<{ server: Server; base: string }> {
  const { app } = createServer(overrides)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` }
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

const webMode = { desktop: false, apiSecret: '', localRoots: new Map(), initialToken: '' }

test('web mode: a same-origin browser request (the dev proxy) reaches the API without the cookie', async () => {
  const { server, base } = await listen(webMode)
  try {
    // With `npm run dev` the browser's page is on the Vite origin and /api is
    // proxied; Vite forwards Sec-Fetch-Site: same-origin and never sets the cookie.
    const sameOrigin = await fetch(`${base}/api/config`, { headers: { 'Sec-Fetch-Site': 'same-origin' } })
    assert.equal(sameOrigin.status, 200)

    // Anything else still needs the cookie, which these requests do not carry.
    for (const site of ['cross-site', 'same-site', 'none']) {
      const refused = await fetch(`${base}/api/config`, { headers: { 'Sec-Fetch-Site': site } })
      assert.equal(refused.status, 401, `Sec-Fetch-Site: ${site} must not pass without the cookie`)
    }

    // The Host check still applies: a same-origin claim with a foreign Host (DNS rebinding) is refused.
    const foreign = await new Promise<number>((resolve, reject) => {
      const req = httpGet(
        `${base}/api/config`,
        { headers: { Host: 'attacker.example', 'Sec-Fetch-Site': 'same-origin' } },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
    })
    assert.equal(foreign, 403)
  } finally {
    await close(server)
  }
})

test('web mode: the GitHub callback is reached without the cookie, and a forged OAuth state is still refused', async () => {
  // OAuth is configured, so the refusal below is about the state, not a missing config.
  const { server, base } = await listen({
    ...webMode,
    publicUrl: 'http://127.0.0.1:5173',
    oauth: { clientId: 'test-client', clientSecret: 'test-secret', redirectUri: 'http://127.0.0.1:5173/api/auth/github/callback' },
  })
  try {
    // GitHub's redirect is cross-site, so no cookie arrives. Before the fix this
    // answered 401 JSON; now the route runs and refuses the unknown state by redirecting back.
    const forged = await fetch(`${base}/api/auth/github/callback?code=abc&state=forged`, { redirect: 'manual' })
    assert.equal(forged.status, 302, 'the callback is reached without the cookie')
    const location = decodeURIComponent(forged.headers.get('location') ?? '')
    assert.ok(location.startsWith('http://127.0.0.1:5173/?auth=error'), `redirects back to the app: ${location}`)
    assert.ok(location.includes('Invalid GitHub sign-in response'), 'the unknown state is refused by the route')

    // The same callback without a state is refused the same way (no session gate, no 401).
    const missing = await fetch(`${base}/api/auth/github/callback?code=abc`, { redirect: 'manual' })
    assert.equal(missing.status, 302)

    // Other API routes still need the cookie, even with the callback exempt.
    const other = await fetch(`${base}/api/auth/github/url`, { redirect: 'manual' })
    assert.equal(other.status, 401)
  } finally {
    await close(server)
  }
})
