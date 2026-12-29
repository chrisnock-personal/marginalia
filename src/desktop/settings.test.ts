import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readSettings, writeSettings } from './settings'

test('desktop settings are written owner-only, including over an older file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'marginalia-settings-'))
  try {
    const file = join(dir, 'settings.json')
    writeSettings(file, { repos: [{ id: 'notes', path: '/home/user/notes' }] })
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(readSettings(file).repos[0]?.id, 'notes')

    chmodSync(file, 0o644)
    writeSettings(file, { repos: [] })
    assert.equal(statSync(file).mode & 0o777, 0o600)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
