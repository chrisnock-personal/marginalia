// Issue #18: in web mode without MARGINALIA_API_SECRET the API answered
// anything on the loopback port, and asset responses carried no CSP or
// nosniff, so opening an SVG asset URL ran its script on Marginalia's own
// origin - close enough to read local repos and drive /api/publish with
// the user's PAT.
import assert from 'node:assert/strict'
import { get as httpGet, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer } from './index'

test('web mode: assets are inert, /api needs the browser session, foreign hosts are refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marginalia-hardening-'))
  let server: Server | undefined
  try {
    const repo = join(dir, 'repo')
    mkdirSync(join(repo, 'assets'), { recursive: true })
    writeFileSync(
      join(repo, 'assets', 'evil.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.cookie)</script></svg>',
    )

    const { app } = createServer({
      desktop: false,
      apiSecret: '',
      localRoots: new Map([['test', repo]]),
      initialToken: '',
    })
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve) => server!.once('listening', resolve))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

    // No configured secret: /api refuses a request without the same-origin
    // browser session cookie, and a non-/api response hands the cookie out.
    const rejected = await fetch(`${base}/api/config`)
    assert.equal(rejected.status, 401)

    const page = await fetch(`${base}/`)
    const session = (page.headers.get('set-cookie') ?? '').split(';')[0]
    assert.ok(session.startsWith('marginalia_web='), 'the page sets the session cookie')

    const withCookie = await fetch(`${base}/api/config`, { headers: { Cookie: session } })
    assert.equal(withCookie.status, 200)

    // The SVG asset is served inert: sandboxed, no script, opaque origin.
    const asset = await fetch(`${base}/api/repos/local/test/asset?path=assets/evil.svg`, {
      headers: { Cookie: session },
    })
    assert.equal(asset.status, 200)
    const csp = asset.headers.get('content-security-policy') ?? ''
    assert.ok(csp.includes('sandbox'), `CSP must sandbox the document: ${csp}`)
    assert.ok(csp.includes("default-src 'none'"), `CSP must allow nothing: ${csp}`)
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(asset.headers.get('content-type'), 'image/svg+xml')
    assert.match(await asset.text(), /alert\(document\.cookie\)/)

    // A foreign Host header never reaches the API: DNS rebinding dies here.
    const foreign = await new Promise<number>((resolve, reject) => {
      const req = httpGet(`${base}/api/config`, { headers: { Host: 'attacker.example' } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
    })
    assert.equal(foreign, 403)
  } finally {
    await new Promise<void>((resolve) => server?.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
})
