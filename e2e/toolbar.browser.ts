// Real-browser checks for the editor toolbar at phone and desktop widths.
// Run with: npm run test:browser (needs MARGINALIA_CHROMIUM set to a Chromium binary).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, type Browser, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'

const executablePath = process.env.MARGINALIA_CHROMIUM
if (!executablePath) throw new Error('Set MARGINALIA_CHROMIUM to a Chromium binary')

let server: ViteDevServer
let browser: Browser
let baseUrl = ''

interface Shown {
  label: string
  top: number
  left: number
  right: number
}

// Every toolbar control that is on screen right now, in DOM order.
async function shownControls(page: Page): Promise<Shown[]> {
  return page.$$eval('.toolbar button', (buttons) =>
    buttons
      .filter((button) => (button as HTMLElement).offsetParent !== null)
      .map((button) => {
        const rect = button.getBoundingClientRect()
        return {
          label: (button.textContent ?? '').trim(),
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        }
      }),
  )
}

// Controls on one row: their tops differ by at most a couple of pixels.
function assertOneRow(shown: Shown[]): void {
  const tops = shown.map((c) => c.top)
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, `all controls share one row (tops ${tops.join(', ')})`)
}

async function openPage(width: number, height: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(`${baseUrl}/e2e/toolbar.html`)
  await page.waitForSelector('.toolbar .tool-bold')
  await page.evaluate(() => document.fonts.ready)
  return page
}

before(async () => {
  server = await createServer({ configFile: false, root: process.cwd(), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } })
  await server.listen()
  baseUrl = server.resolvedUrls!.local[0].replace(/\/$/, '')
  browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
})

after(async () => {
  await browser?.close()
  await server?.close()
})

// Phone widths the row must fit. Quote moves under More at 340 px and below.
const PHONE_ROWS: Array<{ width: number; row: string[]; moreFirst: string[] }> = [
  { width: 390, row: ['B', 'I', 'List', 'Quote', 'Table', 'More ▾', 'Comment'], moreFirst: [] },
  { width: 375, row: ['B', 'I', 'List', 'Quote', 'Table', 'More ▾', 'Comment'], moreFirst: [] },
  { width: 360, row: ['B', 'I', 'List', 'Quote', 'Table', 'More ▾', 'Comment'], moreFirst: [] },
  { width: 320, row: ['B', 'I', 'List', 'Table', 'More ▾', 'Comment'], moreFirst: ['Quote'] },
]

describe('toolbar on phones (320 to 390 px)', () => {
  for (const { width, row, moreFirst } of PHONE_ROWS) {
    it(`fits one row at ${width} px with no sideways scroll`, async () => {
      const page = await openPage(width, 740)
      try {
        const shown = await shownControls(page)
        assert.deepEqual(shown.map((c) => c.label), row)
        assertOneRow(shown)
        for (const control of shown.filter((c) => c.label === 'B' || c.label === 'I')) {
          assert.ok(control.right - control.left >= 32, `${control.label} is wide enough to tap`)
        }
        for (const control of shown) {
          assert.ok(control.left >= 0 && control.right <= width, `${control.label} is on screen`)
        }
        const overflow = await page.evaluate(() => {
          const toolbar = document.querySelector('.toolbar') as HTMLElement
          return {
            toolbar: toolbar.scrollWidth - toolbar.clientWidth,
            page: document.documentElement.scrollWidth - window.innerWidth,
          }
        })
        assert.equal(overflow.toolbar, 0, 'toolbar does not scroll sideways')
        assert.equal(overflow.page, 0, 'page does not scroll sideways')
      } finally {
        await page.close()
      }
    })

    it(`puts the other tools under More at ${width} px, all on screen`, async () => {
      const page = await openPage(width, 740)
      try {
        await page.click('text=More ▾')
        const panel = page.locator('.tool-more-panel')
        assert.deepEqual(
          await panel.locator('button').allTextContents(),
          [...moreFirst, 'Heading', 'Numbers', 'Code', 'Image link', 'Upload'],
        )
        const box = await panel.boundingBox()
        assert.ok(box, 'More panel is shown')
        assert.ok(box.x >= 0 && box.x + box.width <= width, 'More panel fits the screen')
        assert.ok(box.y + box.height <= 740, 'More panel fits the screen height')
      } finally {
        await page.close()
      }
    })
  }

  it('closes More with Escape right after opening it, and returns focus to More', async () => {
    const page = await openPage(390, 844)
    try {
      await page.click('text=More ▾')
      assert.equal(await page.locator('.tool-more-panel').count(), 1, 'More is open')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('.tool-more-panel').count(), 0, 'Escape closed More')
      const focused = await page.evaluate(() => document.activeElement?.textContent?.trim())
      assert.equal(focused, 'More ▾', 'focus is back on More')
    } finally {
      await page.close()
    }
  })

  it('closes More with Escape when focus is inside the panel', async () => {
    const page = await openPage(390, 844)
    try {
      await page.click('text=More ▾')
      await page.locator('.tool-more-panel button').first().focus()
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('.tool-more-panel').count(), 0, 'Escape closed More')
    } finally {
      await page.close()
    }
  })

  it('runs a command chosen from More and closes the panel', async () => {
    const page = await openPage(390, 844)
    try {
      await page.click('text=More ▾')
      await page.click('.tool-more-panel >> text=Numbers')
      assert.equal(await page.locator('.ProseMirror ol').count(), 1, 'Numbers made a numbered list')
      assert.equal(await page.locator('.tool-more-panel').count(), 0, 'More closes after a choice')
    } finally {
      await page.close()
    }
  })

  it('shows table row and column tools under More once the cursor is in a table', async () => {
    const page = await openPage(390, 844)
    try {
      await page.click('.toolbar >> text=Table')
      assert.equal(await page.locator('.ProseMirror table').count(), 1, 'Table inserted a table')
      await page.click('text=More ▾')
      assert.deepEqual(
        await page.locator('.tool-more-panel button').allTextContents(),
        ['Heading', 'Numbers', 'Code', 'Image link', 'Upload', '+ row', '+ col', '− row', '− col'],
      )
    } finally {
      await page.close()
    }
  })
})

describe('toolbar at 1280 px (desktop)', () => {
  it('keeps every control in one row, in the original order, with no More menu', async () => {
    const page = await openPage(1280, 800)
    try {
      const shown = await shownControls(page)
      assert.deepEqual(shown.map((c) => c.label), ['B', 'I', 'Heading', 'List', 'Numbers', 'Quote', 'Code', 'Table', 'Image link', 'Upload', 'Comment'])
      assertOneRow(shown)
      assert.equal(await page.locator('.tool-more').count(), 0, 'no More menu on desktop')
      const overflow = await page.evaluate(() => {
        const toolbar = document.querySelector('.toolbar') as HTMLElement
        return toolbar.scrollWidth - toolbar.clientWidth
      })
      assert.equal(overflow, 0, 'toolbar does not scroll sideways')
    } finally {
      await page.close()
    }
  })
})
