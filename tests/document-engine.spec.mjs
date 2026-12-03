import { expect, test } from '@playwright/test'
import { PDFDocument, StandardFonts } from 'pdf-lib'

async function samplePdf(pages = 8) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const page = pdf.addPage([550, 720])
    page.drawText(`Question ${i + 1}. Find the derivative.`, { x: 42, y: 610, size: 22, font })
  }
  return Buffer.from(await pdf.save())
}

async function draw(page, path) {
  await page.mouse.move(...path[0])
  await page.mouse.down()
  for (const [x, y] of path.slice(1)) await page.mouse.move(x, y, { steps: 6 })
  await page.mouse.up()
}

async function scrollTop(viewport) {
  return viewport.evaluate(root => root.scrollTop)
}

test('the shared reader virtualizes PDF pages and pauses auto-scroll for scribbles', async ({ page }) => {
  await page.goto('/?view=notebooks')
  await page.locator('input[type=file]').setInputFiles({
    name: 'Calculus.pdf', mimeType: 'application/pdf', buffer: await samplePdf(),
  })
  await expect(page.getByRole('heading', { name: 'Calculus.pdf' })).toBeVisible()
  const viewport = page.getByRole('region', { name: 'Document pages' })
  await expect(page.locator('[data-surface]')).toHaveCount(3)
  const firstPage = page.locator('[data-surface="0"]')
  await expect(firstPage.locator('.textLayer')).toContainText('Find the derivative')
  await page.getByRole('button', { name: 'Auto-scroll' }).click()
  await expect.poll(() => scrollTop(viewport)).toBeGreaterThan(15)

  await page.getByRole('button', { name: 'Pen', exact: true }).click()
  await expect(page.locator('#doc-scroll-state')).toHaveText('Paused for ink')
  await viewport.scrollIntoViewIfNeeded()
  const ink = firstPage.locator('.doc-ink')
  const box = await ink.boundingBox()
  const clip = await viewport.boundingBox()
  const x = box.x + box.width * .33
  const y = Math.max(clip.y + 65, box.y + 70)
  const stopped = await scrollTop(viewport)
  const stylus = await page.context().newCDPSession(page)
  const send = (type, x, y, buttons, force = 0) => stylus.send('Input.dispatchMouseEvent', {
    type, x, y, buttons, force, pointerType: 'pen', button: buttons || type === 'mouseReleased' ? 'left' : 'none', clickCount: 1,
  })
  await send('mousePressed', x, y, 1, .2)
  for (let i = 1; i <= 8; i++) await send('mouseMoved', x + i * 7, y + i, 1, .2 + i * .08)
  await send('mouseReleased', x + 56, y + 8, 0)
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveCount(1)
  await expect.poll(() => scrollTop(viewport)).toBe(stopped)

  await page.getByRole('button', { name: 'Auto-scroll' }).click()
  await page.getByRole('button', { name: 'Eraser', exact: true }).click()
  await viewport.scrollIntoViewIfNeeded()
  const after = await ink.boundingBox()
  await draw(page, [[after.x + after.width * .33 + 28, y - 10], [after.x + after.width * .33 + 28, y + 18]])
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveCount(0)

  await page.getByRole('button', { name: 'Text Box' }).click()
  await viewport.scrollIntoViewIfNeeded()
  const notesBox = await ink.boundingBox()
  await page.mouse.click(notesBox.x + notesBox.width * .32, y + 24)
  await page.getByRole('textbox', { name: 'Note' }).fill('Check the chain rule')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(ink.locator('text')).toContainText('Check the chain rule')

  const pageNumber = page.getByRole('spinbutton', { name: 'Go to page' })
  await pageNumber.fill('6')
  await pageNumber.press('Enter')
  await expect(page.locator('[data-surface]')).toHaveCount(5)
  await expect(firstPage).toHaveCount(0)
  const speeds = await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('zikread')
      request.onsuccess = () => resolve(request.result)
    })
    return await new Promise(resolve => {
      const request = db.transaction('page_speeds').objectStore('page_speeds').count()
      request.onsuccess = () => { resolve(request.result); db.close() }
    })
  })
  expect(speeds).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export PDF' }).click()
  expect((await download).suggestedFilename()).toBe('Calculus — annotated.pdf')
})

test('exercise regions create study items and the answer scheme persists', async ({ page }) => {
  await page.goto('/?view=exercises')
  await page.getByRole('button', { name: 'New question' }).click()
  await page.getByLabel('Title').fill('Differentiation practice')
  await page.getByLabel('Markdown or text').fill('# Question\n\nFind the ==derivative== of x squared.')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.locator('.doc-rich-text mark')).toHaveText('derivative')
  await page.getByRole('combobox', { name: 'Exercise status' }).selectOption('Got Wrong')
  await page.getByRole('button', { name: 'Answer Scheme' }).click()
  await page.getByRole('button', { name: 'Add answer' }).click()
  await page.getByRole('textbox', { name: 'Answer', exact: true }).fill('2x')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Answer Scheme' })).toContainText('2x')
  await page.getByRole('button', { name: 'Answer Scheme' }).click()

  await page.getByRole('button', { name: 'Lasso', exact: true }).click()
  const mark = page.locator('.doc-rich-text mark')
  const viewport = page.getByRole('region', { name: 'Document pages' })
  await viewport.scrollIntoViewIfNeeded()
  const box = await mark.boundingBox()
  const points = [[box.x - 4, box.y - 4], [box.x + box.width + 4, box.y - 4],
    [box.x + box.width + 4, box.y + box.height + 4], [box.x - 4, box.y + box.height + 4], [box.x - 4, box.y - 4]]
  await draw(page, points)
  await expect(page.locator('.doc-selection-summary')).toContainText('derivative')
  await page.getByRole('button', { name: 'Create SRS Card' }).click()
  await expect(page.getByText('SRS card created.')).toBeVisible()
  await page.getByRole('button', { name: 'Send to Memorize' }).click()
  await expect(page.getByText('Saved to Memorize.')).toBeVisible()
  await page.goto('/?view=srs')
  await expect(page.getByRole('heading', { name: 'Differentiation practice' })).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.getByText('2x', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /4 Easy/ }).click()
  await expect(page.getByText(/Next review/)).toBeVisible()
  await page.goto('/?view=memorize')
  await page.getByRole('button', { name: /Differentiation practice/ }).click()
  await expect(page.getByRole('heading', { name: 'Differentiation practice' })).toBeVisible()
  await page.goto('/?view=exercises')
  await page.getByRole('button', { name: /Differentiation practice/ }).click()
  await expect(page.getByRole('combobox', { name: 'Exercise status' })).toHaveValue('Got Wrong')
})
