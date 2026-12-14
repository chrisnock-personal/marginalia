// Issue #20: `inside()` checked the resolved path without following
// symlinks, so a symlink committed to a repo (for example from a
// contributor's branch that was checked out) let readFile and readAsset
// return any file the Marginalia process can read, such as ~/.ssh keys.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LocalGitProvider } from './local'

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

test('a committed symlink cannot make reads escape the repo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marginalia-symlink-'))
  try {
    const repo = join(dir, 'repo')
    const remote = join(dir, 'remote.git')
    mkdirSync(remote)
    mkdirSync(join(repo, 'docs', 'assets'), { recursive: true })
    git(['init', '--bare', '--initial-branch=main'], remote)
    git(['init', '--initial-branch=main'], repo)
    git(['config', 'user.name', 'Test'], repo)
    git(['config', 'user.email', 'test@localhost'], repo)
    writeFileSync(join(repo, 'docs', 'guide.md'), '# Guide\n')
    writeFileSync(join(repo, 'docs', 'assets', 'real.png'), 'png-bytes')

    // Outside the repo: what an escape would reach.
    const secret = join(dir, 'outside-secret.txt')
    writeFileSync(secret, 'ssh-key-bytes')
    symlinkSync(secret, join(repo, 'docs', 'escape.png'))
    symlinkSync(secret, join(repo, 'docs', 'escape.md'))
    // A symlink that stays inside the repo keeps working.
    symlinkSync('assets/real.png', join(repo, 'docs', 'inner.png'))
    git(['add', '.'], repo)
    git(['commit', '-m', 'initial'], repo)
    git(['remote', 'add', 'origin', remote], repo)

    const provider = new LocalGitProvider(new Map([['test', repo]]))

    await assert.rejects(() => provider.readAsset('test', 'docs/escape.png'), /Path escapes repo/)
    await assert.rejects(() => provider.readFile('test', 'docs/escape.md'), /Path escapes repo/)
    await assert.rejects(() => provider.readFile('test', 'docs/../docs/escape.md'), /Invalid relative path/)

    // The same guard must hold when a publish writes through a path that
    // is a committed symlink in the base checkout.
    await assert.rejects(
      () =>
        provider.publish({
          provider: 'local',
          repo: 'test',
          baseRef: 'main',
          branch: 'marginalia/escape-attempt',
          commitMessage: 'try to escape',
          files: [{ path: 'docs/escape.png', content: 'evil' }],
          comments: { version: 1, comments: [] },
        }),
      /Path escapes repo/,
    )

    // Ordinary reads, and a symlink that stays inside, are unaffected. A
    // ref read serves the committed blob: for a symlink that is its target
    // path, never the file it points at.
    assert.match((await provider.readFile('test', 'docs/guide.md')) ?? '', /Guide/)
    assert.equal((await provider.readAsset('test', 'docs/inner.png'))?.toString(), 'png-bytes')
    assert.match((await provider.readAsset('test', 'docs/escape.png', 'main'))?.toString() ?? '', /outside-secret\.txt/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
