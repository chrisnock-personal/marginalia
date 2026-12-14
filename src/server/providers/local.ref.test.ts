// Issue #19: the local provider fell back to the raw `ref` query value
// when rev-parse could not resolve it, and passed it to `git show` and
// `git ls-tree` without `--end-of-options`. A ref like
// `--output=/home/<user>/evil` made git write the shown file to
// `/home/<user>/evil:README.md`, reachable in web mode with a plain
// cross-site <img> GET.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LocalGitProvider } from './local'

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

test('option-like refs are refused and never reach git as options', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marginalia-ref-'))
  try {
    const remote = join(dir, 'remote.git')
    const repo = join(dir, 'repo')
    mkdirSync(remote)
    mkdirSync(repo)
    git(['init', '--bare', '--initial-branch=main'], remote)
    git(['init', '--initial-branch=main'], repo)
    git(['config', 'user.name', 'Test'], repo)
    git(['config', 'user.email', 'test@localhost'], repo)
    writeFileSync(join(repo, 'README.md'), '# Test repo\n')
    writeFileSync(join(repo, 'logo.png'), 'png-bytes')
    git(['add', '.'], repo)
    git(['commit', '-m', 'initial'], repo)
    git(['remote', 'add', 'origin', remote], repo)
    git(['push', '--quiet', 'origin', 'main'], repo)

    const provider = new LocalGitProvider(new Map([['test', repo]]))

    // The file that `git show --output=…` would create on main.
    const wouldWrite = join(dir, 'written:README.md')
    const optionRef = `--output=${join(dir, 'written')}`

    assert.equal(await provider.readFile('test', 'README.md', optionRef), null)
    assert.equal(await provider.readAsset('test', 'logo.png', optionRef), null)
    await assert.rejects(() => provider.listMarkdownFiles('test', optionRef), /Unknown ref/)
    assert.equal(existsSync(wouldWrite), false, 'git must not create files from a ref')

    // Refuse, do not silently serve HEAD either.
    assert.equal(await provider.readFile('test', 'README.md', 'no-such-branch'), null)

    // Valid refs keep working: the origin branch, and a bare SHA.
    const sha = git(['rev-parse', 'HEAD'], repo)
    assert.match((await provider.readFile('test', 'README.md', 'main')) ?? '', /Test repo/)
    assert.match((await provider.readFile('test', 'README.md', sha)) ?? '', /Test repo/)
    assert.ok((await provider.listAssets('test', 'main')).some((asset) => asset.path === 'logo.png'))
    assert.equal((await provider.readAsset('test', 'logo.png', 'main'))?.toString(), 'png-bytes')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
