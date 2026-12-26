import { expect, test } from '@playwright/test'

async function loadSample(page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Load example semester' }).click()
  await page.getByRole('button', { name: 'Load example', exact: true }).click()
  await expect(page.locator('main').getByRole('button', { name: /CS 301.*Data Structures/ })).toBeVisible()
}

test('Pass 1–4 overhaul: Study hub, course folders, full-screen reader + undo/color, Anki deck tree + learn-ahead, linked tasks, and batch CGPA', async ({ page, isMobile }) => {
  await loadSample(page)

  // Pass 1: Mobile 5-tab bar & Center Focus Sheet (or Desktop Focus Popover)
  if (isMobile) {
    const bottomNav = page.getByRole('navigation', { name: 'Mobile navigation' })
    await expect(bottomNav.getByRole('button')).toHaveCount(5)
    await bottomNav.getByRole('button', { name: /Focus timer/ }).click()
    await expect(page.getByRole('dialog', { name: 'Focus timer panel' })).toBeVisible()
    await page.getByRole('dialog', { name: 'Focus timer panel' }).getByRole('button', { name: 'Close focus timer' }).click()
    await bottomNav.getByRole('button', { name: 'Study' }).click()
  } else {
    await page.getByRole('button', { name: 'Open focus timer' }).click()
    await expect(page.getByRole('dialog', { name: 'Focus timer panel' })).toBeVisible()
    await page.getByRole('dialog', { name: 'Focus timer panel' }).getByRole('button', { name: 'Close focus timer' }).click()
    await page.getByRole('navigation', { name: 'Workspace views' }).getByRole('button', { name: 'Study', exact: true }).click()
  }

  // Pass 1: Unified Study sticky segmented switcher + Course folders
  const switcher = page.getByRole('tablist', { name: 'Study workspace sections' })
  await expect(switcher.getByRole('tab')).toHaveCount(4)

  // Create a notebook in CS 301 folder
  await page.getByRole('button', { name: 'New notebook' }).click()
  await page.getByLabel('Title').fill('Graph Algorithms Notes')
  await page.getByRole('dialog').getByLabel('Course folder').selectOption({ label: 'CS 301 · Data Structures' })
  await page.getByLabel('Markdown or text').fill('# Graphs\n\nBreadth-first search visits vertices level by level.')
  await page.getByRole('button', { name: 'Create' }).click()

  // Pass 2: Always-visible Reader Pill, Real Speed Multiplier, Full-Screen Toggle, Ink Color Picker & Undo/Redo
  await expect(page.getByRole('button', { name: 'Auto-scroll' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Previous page' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible()
  await page.getByRole('button', { name: 'Increase scroll pace' }).click()
  await expect(page.locator('.autoscroll-pill')).toContainText('1.3x')

  // Open color picker and pick terracotta swatch, draw a stroke, then undo & redo
  await page.getByRole('button', { name: 'Pen', exact: true }).click()
  await page.getByRole('button', { name: 'Ink color and stroke settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Ink color, width, and opacity' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Ink color, width, and opacity' }).getByRole('button', { name: 'Terracotta ink' }).click()
  await page.getByRole('button', { name: 'Close ink picker' }).click()

  const ink = page.locator('[data-surface="0"] .doc-ink')
  const box = await ink.boundingBox()
  await page.mouse.move(box.x + box.width * 0.25, box.y + 80)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.55, box.y + 100, { steps: 6 })
  await page.mouse.up()
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveCount(1)
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveAttribute('fill', '#B4432F')

  await page.getByRole('button', { name: 'Undo ink' }).click()
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveCount(0)
  await expect(page.locator('.reader-toast')).toHaveText('Undone')
  await page.getByRole('button', { name: 'Redo ink' }).click()
  await expect(ink.locator('[data-ink-kind=pen]')).toHaveCount(1)

  // Toggle Full-Screen reading mode and exit
  await page.getByRole('button', { name: 'Full Screen' }).click()
  await expect(page.locator('.doc-reader-fullscreen')).toBeVisible()
  await page.getByRole('button', { name: 'Exit full screen' }).first().click()
  await expect(page.locator('.doc-reader-fullscreen')).toHaveCount(0)

  // Go back to Library and verify Course Folder + Move to Course
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.getByRole('region', { name: /CS 301 Data Structures folder/ })).toContainText('Graph Algorithms Notes')
  await page.getByRole('region', { name: /CS 301 Data Structures folder/ }).getByRole('button', { name: 'Move to course' }).click()
  await page.getByRole('dialog', { name: 'Move to Course' }).getByLabel('Course folder').selectOption({ label: 'MAT 204 · Linear Algebra' })
  await page.getByRole('dialog', { name: 'Move to Course' }).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.getByRole('region', { name: /MAT 204 Linear Algebra folder/ })).toContainText('Graph Algorithms Notes')

  // Pass 3: Anki Flashcards Deck Tree, Cloze Wrap, and Learn-Ahead Re-queuing
  await switcher.getByRole('tab', { name: 'Flashcards' }).click()
  await page.getByRole('button', { name: 'New deck', exact: true }).click()
  await page.getByLabel('Deck name').fill('Algorithms Core')
  await page.getByLabel('Deck course').selectOption({ label: 'CS 301 · Data Structures' })
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Deck tree' })).toContainText('Algorithms Core')

  await page.getByRole('button', { name: 'Add card', exact: true }).click()
  const cardDialog = page.getByRole('dialog', { name: 'Add card' })
  await cardDialog.getByLabel('Card title').fill('BFS Complexity')
  const frontInput = cardDialog.getByLabel('Prompt')
  await frontInput.fill('BFS runs in O(V+E)')
  await cardDialog.getByRole('button', { name: '[…] Cloze Wrap' }).click()
  await expect(cardDialog.getByLabel('Cloze text')).toHaveValue(/\{\{c1::/)
  await cardDialog.getByRole('button', { name: 'Add card' }).click()

  // Press Again (1m) -> Learn-ahead keeps card in session instead of Queue complete!
  const review = page.getByRole('article', { name: 'Current review card' })
  await review.getByRole('button', { name: 'Show answer' }).click()
  await review.getByRole('button', { name: /1 Again/ }).click()
  await expect(page.getByRole('article', { name: 'Current review card' })).toBeVisible()
  await expect(review.locator('.anki-count-learn')).toHaveText('1')

  // Pass 3: Cross-Linked Task -> tapping chip opens the linked Notebook directly
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Tasks' }).click()
  } else {
    await page.getByRole('navigation', { name: 'Workspace views' }).getByRole('button', { name: 'Tasks', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Assignment', exact: true }).click()
  const taskDialog = page.getByRole('dialog', { name: 'Add assignment' })
  await taskDialog.getByLabel('Assignment name').fill('Study Graph Notes')
  await taskDialog.getByLabel('Linked resource type').selectOption('notebook')
  await taskDialog.getByLabel('Linked resource item').selectOption({ label: 'Graph Algorithms Notes' })
  await taskDialog.getByLabel('Linked page number').fill('1')
  await taskDialog.getByRole('button', { name: 'Save', exact: true }).click()

  const linkChip = page.getByRole('button', { name: /Open linked notebook: Graph Algorithms Notes/ })
  await expect(linkChip).toBeVisible()
  await linkChip.click()
  await expect(page.getByRole('heading', { name: 'Graph Algorithms Notes' })).toBeVisible()

  // Pass 4: Grades & CGPA Lump Multi-Subject Batch Modal + Inline Editing + Mode Toggle
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Grades' }).click()
  } else {
    await page.getByRole('navigation', { name: 'Workspace views' }).getByRole('button', { name: 'Grades & CGPA', exact: true }).click()
  }
  await page.getByRole('button', { name: '+ Lump / Add Multiple Subjects' }).click()
  const batchDialog = page.getByRole('dialog', { name: 'Lump / Add Multiple Subjects' })
  await batchDialog.getByLabel('Subject 1 code').fill('CS 410')
  await batchDialog.getByLabel('Subject 1 name').fill('Distributed Systems')
  await batchDialog.getByLabel('Subject 2 code').fill('CS 420')
  await batchDialog.getByLabel('Subject 2 name').fill('Compilers')
  await batchDialog.getByRole('button', { name: 'Save all subjects' }).click()
  await expect(page.locator('main').getByText('CS 410')).toBeVisible()
  await expect(page.locator('main').getByText('CS 420')).toBeVisible()

  // Toggle to Single Course Marks mode and back
  await page.getByRole('tab', { name: 'Single Course Marks' }).click()
  await expect(page.getByLabel('Course for carry marks')).toBeVisible()
  await page.getByRole('tab', { name: 'All-Subjects Simulator' }).click()

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width)
})
