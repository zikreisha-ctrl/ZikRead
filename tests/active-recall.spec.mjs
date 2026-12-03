import { expect, test } from '@playwright/test'

async function loadCourses(page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Load example semester' }).click()
  await page.getByRole('button', { name: 'Load example', exact: true }).click()
  await expect(page.getByRole('button', { name: /CS 301 Data Structures/ })).toBeVisible()
}

async function createDeck(page, name) {
  await page.goto('/?view=srs')
  await page.getByRole('button', { name: 'New deck', exact: true }).click()
  await page.getByLabel('Deck name').fill(name)
  await page.getByLabel('Deck course').selectOption({ label: 'CS 301 · Data Structures' })
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Active deck' })).toBeVisible()
}

async function addBasic(page, title, front, back) {
  await page.getByRole('button', { name: 'Add card', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add card' })
  await dialog.getByLabel('Card title').fill(title)
  await dialog.getByLabel('Prompt').fill(front)
  await dialog.getByLabel('Answer', { exact: true }).fill(back)
  await dialog.getByRole('button', { name: 'Add card' }).click()
}

test('reviews a card with FSRS previews, persists the review, and undoes it with Ctrl+Z', async ({ page }) => {
  await loadCourses(page)
  await createDeck(page, 'Recall lab')
  await addBasic(page, 'Stack', 'What order does a stack use?', 'Last in, first out.')
  const review = page.getByRole('article', { name: 'Current review card' })
  await expect(review.getByText('What order does a stack use?')).toBeVisible()
  await expect(review.getByText('Last in, first out.')).toHaveCount(0)
  await review.getByRole('button', { name: 'Show answer' }).click()
  await expect(review.getByText('Last in, first out.')).toBeVisible()
  const buttons = review.getByRole('button', { name: /^([1-4]) (Again|Hard|Good|Easy)/ })
  await expect(buttons).toHaveCount(4)
  await expect(review.getByRole('button', { name: '1 Again 1m' })).toBeVisible()
  const easy = review.getByRole('button', { name: /^4 Easy/ })
  const due = await easy.getAttribute('title')
  await easy.click()
  await expect(page.getByText(`Next review ${due}`)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Queue complete' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Queue complete' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Undo review/ })).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(page.getByText('Review undone.')).toBeVisible()
  await expect(review.getByRole('button', { name: 'Show answer' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width)
})

test('grades a mocked browser transcript and logs the result to the course deck', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class {
        start() {}
        abort() {}
        stop() {
          this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: 'Um, mitochondrea produce cellular energy.' }, isFinal: true }] })
          this.onend?.()
        }
      },
    })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => { throw new DOMException('Mocked speech API', 'NotAllowedError') },
    })
  })
  await loadCourses(page)
  await createDeck(page, 'Definitions')
  await page.goto('/?view=memorize')
  await page.getByRole('button', { name: 'New passage' }).click()
  await page.getByLabel('Passage title').fill('Cell energy')
  await page.getByLabel('Passage course').selectOption({ label: 'CS 301 · Data Structures' })
  await page.getByLabel('Topic').fill('Cell biology')
  await page.getByLabel('Passage text').fill('Mitochondria produce cellular energy.')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Cell energy' })).toBeVisible()
  await page.getByRole('button', { name: 'Start Blank-Screen Test' }).click()
  const blank = page.getByRole('dialog', { name: 'Blank-screen test' })
  await expect(blank.getByText('Mitochondria produce cellular energy.')).toHaveCount(0)
  await blank.getByRole('button', { name: 'Peek (3 words)' }).click()
  await expect(blank.getByText('Mitochondria produce cellular', { exact: true })).toBeVisible()
  await expect(blank.getByRole('button', { name: 'Peek (3 words)' })).toBeDisabled()
  await blank.getByRole('button', { name: 'Finish and grade' }).click()
  const result = page.getByRole('region', { name: 'Recall results' })
  await expect(result.getByText('100%')).toBeVisible()
  await expect(result.getByTitle('Heard: mitochondrea')).toHaveClass('tolerated')
  await result.getByRole('button', { name: 'Log to FSRS Deck' }).click()
  await expect(result.getByText('Logged to FSRS as Easy.')).toBeVisible()
  await page.goto('/?view=srs')
  await page.getByText('Manage cards').click()
  await expect(page.getByText('Cell energy')).toBeVisible()
  await expect(page.getByRole('button', { name: /Undo review/ })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width)
})

test('imports and exports an occlusion ZIP with its normalized mask and image', async ({ page }) => {
  const { default: JSZip } = await import('jszip')
  const { readFile } = await import('node:fs/promises')
  const zip = new JSZip()
  const cards = [{ type: 'occlusion', title: 'Diagram', front: 'Name the covered region.', back: 'Center',
    media: 'media/diagram.png', alt: 'Sample diagram',
    masks: [{ x: .25, y: .25, width: .5, height: .5 }] }]
  zip.file('deck.json', JSON.stringify({ version: 1, cards }))
  zip.file('media/diagram.png', await readFile(new URL('../src/favicon.png', import.meta.url)))
  await loadCourses(page)
  await createDeck(page, 'Diagrams')
  await page.getByRole('button', { name: 'Import / Export' }).click()
  await page.getByLabel('Deck file').setInputFiles({
    name: 'diagrams.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  })
  await page.getByRole('button', { name: 'Import cards' }).click()
  const review = page.getByRole('article', { name: 'Current review card' })
  await expect(review.getByRole('img', { name: 'Sample diagram' })).toBeVisible()
  const mask = review.getByRole('img', { name: 'Covered region' })
  await expect(mask).toHaveAttribute('style', /left: 25%; top: 25%; width: 50%; height: 50%;/)
  await review.getByRole('button', { name: 'Show answer' }).click()
  await expect(mask).toHaveCount(0)
  await page.getByRole('button', { name: 'Import / Export' }).click()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: 'ZIP', exact: true }).click()
  const archive = await JSZip.loadAsync(await readFile(await (await downloaded).path()))
  const exported = JSON.parse(await archive.file('deck.json').async('string')).cards[0]
  expect(exported.masks).toEqual(cards[0].masks)
  expect(await archive.file(exported.media).async('nodebuffer')).toEqual(await readFile(new URL('../src/favicon.png', import.meta.url)))
})
