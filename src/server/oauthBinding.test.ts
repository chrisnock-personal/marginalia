// The GitHub sign-in callback only accepts a state that was started in this
// browser. Only the refusal paths are exercised here: a sign-in that reaches
// the success path would call GitHub.
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { test } from 'node:test'
import { createServer } from './index'

test('GitHub sign-in: the callback needs the state cookie from the browser that started it', async () => {
  const { app } = createServer({
    desktop: false,
    apiSecret: '',
    localRoots: new Map(),
    initialToken: '',
    oauth: {
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'http://127.0.0.1:5174/api/auth/github/callback',
    },
    publicUrl: 'http://127.0.0.1:5173',
  })
  const server: Server = app.listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

    // Web mode: the page hands out the browser session cookie the API needs.
    const page = await fetch(`${base}/`)
    const session = (page.headers.get('set-cookie') ?? '').split(';')[0]

    const issued = await fetch(`${base}/api/auth/github/url`, { headers: { Cookie: session } })
    assert.equal(issued.status, 200)
    const { url } = (await issued.json()) as { url: string }
    const state = new URL(url).searchParams.get('state') ?? ''
    assert.match(state, /^[0-9a-f]{48}$/)

    const bound = issued.headers.get('set-cookie') ?? ''
    assert.ok(bound.startsWith(`marginalia_oauth=${state};`), `state cookie is set: ${bound}`)
    assert.match(bound, /HttpOnly/)
    assert.match(bound, /SameSite=Lax/)

    const callback = (cookie?: string) =>
      fetch(`${base}/api/auth/github/callback?code=not-a-real-code&state=${state}`, {
        redirect: 'manual',
        headers: cookie ? { Cookie: cookie } : {},
      })

    // The state arrives without this browser's copy: refused before GitHub is called.
    const withoutCookie = await callback()
    assert.equal(withoutCookie.status, 302)
    assert.match(withoutCookie.headers.get('location') ?? '', /auth=error/)

    // Another browser's copy of the state does not match either.
    const otherCopy = await callback(`marginalia_oauth=${'0'.repeat(48)}`)
    assert.match(otherCopy.headers.get('location') ?? '', /auth=error/)
  } finally {
    server.close()
  }
})
