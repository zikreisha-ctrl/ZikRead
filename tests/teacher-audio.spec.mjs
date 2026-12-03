import { test, expect } from '@playwright/test'

const fixtureOwner = '723d4ec5-9df7-4afa-bb22-6d67fc12a54a'
const narration = 'Water returns to the atmosphere. It then condenses.'

function wav(seconds) {
  const rate = 8000
  const samples = rate * seconds
  const bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(1200 * Math.sin(i / 5)), 44 + i * 2)
  return bytes.toString('base64')
}

test('teacher audio plays neural sentences, uses cached audio, and speaks edited scripts offline', async ({ page, context }) => {
  let requests = 0
  await page.route('**/test-supabase/**', async route => {
    if (!route.request().url().endsWith('/teacher-audio')) {
      return route.fulfill({ json: route.request().url().includes('zikread_merge_fields') ? null : [] })
    }
    requests++
    const frames = narration.match(/[^.]+\./g).flatMap((text, index) => [
      ['sentence', { text: text.trim(), index }],
      ['audio', { index, start: index * 3, end: (index + 1) * 3, audio: wav(3) }],
    ])
    frames.push(['done', { count: 2 }])
    return route.fulfill({ contentType: 'text/event-stream',
      body: frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('') })
  })
  await page.addInitScript(({ owner }) => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600
    window.localStorage.setItem('zikread-auth', JSON.stringify({
      access_token: 'test-token', refresh_token: 'refresh', expires_at, expires_in: 3600, token_type: 'bearer',
      user: { id: owner, email: 'study@example.test' },
    }))
    window.spokenSentences = []
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [], speak: utterance => window.spokenSentences.push([utterance.text, utterance.rate]),
      cancel() {}, pause() {}, resume() {},
    } })
  }, { owner: fixtureOwner })
  await page.goto('/?view=notebooks')
  await page.getByRole('button', { name: 'New notebook' }).click()
  await page.getByLabel('Title').fill('Water cycle')
  await page.getByLabel('Markdown or text').fill(narration)
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('button', { name: 'Teacher audio', exact: true }).click()
  const player = page.getByRole('region', { name: 'Teacher audio', exact: true })
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('status')).toContainText('Neural audio')
  await expect(player.locator('[aria-current=true]')).toHaveText('Water returns to the atmosphere.')
  await player.getByRole('button', { name: 'Loop sentence' }).click()
  await player.getByRole('button', { name: 'Set loop here' }).click()
  await expect(player.getByRole('button', { name: 'Loop region' })).toHaveAttribute('aria-pressed', 'true')
  await player.getByLabel('Playback speed').selectOption('2')
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('zikread')
      request.onsuccess = () => resolve(request.result)
    })
    return new Promise(resolve => {
      const request = db.transaction('teacher_audio_cache').objectStore('teacher_audio_cache').count()
      request.onsuccess = () => { resolve(request.result); db.close() }
    })
  })).toBe(1)
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('button', { name: 'Teacher audio', exact: true }).click()
  await page.getByRole('button', { name: 'Teacher audio', exact: true }).click()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('status')).toContainText('Neural audio')
  expect(requests).toBe(1)
  await page.getByRole('button', { name: 'Teacher audio', exact: true }).click()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Teacher audio', exact: true }).click()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('status')).toHaveText('Browser speech')
  await player.getByRole('button', { name: 'Teacher Script' }).click()
  const drawer = page.getByRole('dialog', { name: 'Teacher Script' })
  await drawer.getByRole('textbox', { name: 'Script' }).fill('Edited offline narration.')
  await drawer.getByRole('button', { name: 'Save script' }).click()
  await expect(drawer).toBeHidden()
  await player.getByLabel('Playback speed').selectOption('0.75')
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('status')).toHaveText('Browser speech')
  await expect(player.locator('[aria-current=true]')).toHaveText('Edited offline narration.')
  await expect.poll(() => page.evaluate(() => window.spokenSentences)).toEqual([['Water returns to the atmosphere.', 1], ['Edited offline narration.', .75]])
  expect(requests).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width)
})

test('workspace Tiptap notes survive closing the editor while offline', async ({ page, context, isMobile }) => {
  await page.goto('/')
  await context.setOffline(true)
  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sync Status' })).toBeVisible()
  await page.getByRole('button', { name: 'Workspace notes' }).click()
  const notes = page.getByRole('textbox', { name: 'Notes' })
  await notes.fill('A draft written offline')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Workspace notes' }).click()
  await expect(notes).toHaveText('A draft written offline')
})
