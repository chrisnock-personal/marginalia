import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAppFrame } from './ipcGuard'

test('IPC: only the app page origin is trusted', () => {
  const app = 'http://127.0.0.1:52000'
  assert.equal(isAppFrame('http://127.0.0.1:52000/', app), true)
  assert.equal(isAppFrame('http://127.0.0.1:52000/some/path?x=1', app), true)
  assert.equal(isAppFrame('http://127.0.0.1:52001/', app), false)
  assert.equal(isAppFrame('http://localhost:52000/', app), false)
  assert.equal(isAppFrame('https://evil.example/', app), false)
  assert.equal(isAppFrame('about:blank', app), false)
  assert.equal(isAppFrame('not a url', app), false)
  assert.equal(isAppFrame(undefined, app), false)
  assert.equal(isAppFrame('http://127.0.0.1:52000/', ''), false)
})
