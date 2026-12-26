import { expect, test } from '@playwright/test';

function observeErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

async function sample(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load example semester' }).click();
  await page.getByRole('button', { name: 'Load example', exact: true }).click();
  await expect(page.locator('main').getByRole('button', { name: /CS 301.*Data Structures/ })).toBeVisible();
}

async function navigate(page, name, mobile) {
  if (mobile) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('dialog').getByRole('navigation', { name: 'Workspace views' }).getByRole('button', { name, exact: true }).click();
  } else {
    await page.getByRole('navigation', { name: 'Workspace views' }).getByRole('button', { name, exact: true }).click();
  }
}

async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
}

test('grades, solver, and editable scale work across responsive layouts', async ({ page, isMobile }) => {
  const errors = observeErrors(page);
  await sample(page);
  await fits(page);
  if (isMobile) expect(page.viewportSize().width).toBe(375);
  else {
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
  }

  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: 'Search workspace' });
  await search.fill('structures');
  await search.press('Enter');
  await expect(page.getByRole('heading', { name: 'Data Structures' })).toBeVisible();
  const targets = page.getByRole('region', { name: 'Final exam targets' });
  await expect(targets.getByRole('row', { name: /90%.*97.5%.*High Push/ })).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Midterm weight' }).fill('29');
  await page.getByRole('spinbutton', { name: 'Midterm weight' }).press('Enter');
  await expect(page.getByText('Weights total 99%.')).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Midterm weight' }).fill('30');
  await page.getByRole('spinbutton', { name: 'Midterm weight' }).press('Enter');
  await expect(page.getByText('Weights total 99%.')).toHaveCount(0);
  await fits(page);

  await navigate(page, 'Grades & CGPA', isMobile);
  await page.getByRole('spinbutton', { name: 'Target cumulative CGPA' }).fill('3.00');
  await page.getByRole('button', { name: 'Auto-Solve Needed Finals' }).click();
  await expect(page.getByText('Minimum combined final percentages applied.')).toBeVisible();
  await expect(page.getByRole('slider')).toHaveCount(4);
  await expect(page.getByRole('slider', { name: 'What-if final for CS 301' })).toBeEnabled();
  await fits(page);

  await page.getByRole('button', { name: 'Edit Grade Scale' }).click();
  await page.getByRole('spinbutton', { name: 'Minimum percent 1' }).fill('89');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Edit Grade Scale' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Minimum percent 1' })).toHaveValue('89');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('planner, theme, and daily focus survive navigation and reload', async ({ page, isMobile }) => {
  const errors = observeErrors(page);
  await sample(page);
  await navigate(page, 'Timetable', isMobile);
  await expect(page.getByRole('region', { name: 'Weekly timetable grid' })).toBeVisible();
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.getByLabel('Location').fill('Test lab');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Test lab')).toBeVisible();
  await fits(page);

  await navigate(page, 'Tasks', isMobile);
  const task = page.getByRole('article').filter({ hasText: 'Analysis of sorting algorithms' });
  await task.getByRole('button', { name: 'Add subtask' }).click();
  await page.getByLabel('Subtask name').fill('Run benchmarks');
  await page.getByRole('dialog').getByRole('button', { name: 'Add subtask' }).click();
  await task.getByRole('checkbox', { name: 'Run benchmarks' }).click();
  await expect(task.getByRole('checkbox', { name: 'Run benchmarks' })).toBeChecked();
  await page.getByRole('combobox', { name: 'Filter assignments by course' }).selectOption({ label: 'MAT 204 · Linear Algebra' });
  await expect(page.getByRole('article')).toHaveCount(1);

  await page.clock.install();
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: /Focus timer/ }).click();
  } else {
    await page.getByRole('button', { name: 'Open focus timer' }).click();
  }
  const focusPanel = page.getByRole('dialog', { name: 'Focus timer panel' });
  await focusPanel.getByRole('button', { name: 'Mute completion chime' }).click();
  await focusPanel.getByLabel('Tag a course').selectOption({ label: 'CS 301 · Data Structures' });
  await focusPanel.getByRole('button', { name: 'Custom' }).click();
  await page.getByLabel('Focus minutes').fill('1');
  await page.getByLabel('Break minutes').fill('1');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await focusPanel.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(5_000);
  await focusPanel.getByRole('button', { name: 'Close focus timer' }).click();
  if (isMobile) {
    await expect(page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: /Focus timer 00:5[0-6]/ })).toBeVisible();
  } else {
    await expect(page.getByRole('button', { name: /Focus timer 00:5[0-6]/ })).toBeVisible();
  }
  await page.reload();
  await page.clock.fastForward(56_000);
  await page.goto('/?view=focus');
  await expect(page.locator('.history-row')).toHaveCount(1);
  await expect(page.locator('.history-row')).toContainText('CS 301');
  await expect(page.getByText('Break time').first()).toBeVisible();

  await page.getByRole('button', { name: /Switch to (dark|light) theme/ }).click();
  const afterToggle = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  expect(await page.locator('html').getAttribute('data-theme')).toBe(afterToggle);
  expect(errors).toEqual([]);
});

test('production app reloads offline and keeps local data', async ({ page, context }) => {
  const errors = observeErrors(page);
  await sample(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Semester overview' })).toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: /CS 301.*Data Structures/ })).toBeVisible();
  await expect(page.getByRole('status', { name: /Offline/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a clean workspace supports creating and switching academic context', async ({ page, isMobile }) => {
  const errors = observeErrors(page);
  await page.goto('/');
  await page.locator('main').getByRole('button', { name: 'Add year' }).click();
  await page.getByLabel('Year name').fill('Year A');
  await page.getByRole('dialog').getByRole('button', { name: 'Add year' }).click();
  await page.locator('main').getByRole('button', { name: 'Add semester' }).click();
  await page.getByLabel('Semester name').fill('Semester A');
  await page.getByRole('dialog').getByRole('button', { name: 'Add semester' }).click();
  await page.locator('main').getByRole('button', { name: 'Add course' }).first().click();
  await page.getByLabel('Code', { exact: true }).fill('BIO 101');
  await page.getByLabel('Name', { exact: true }).fill('Biology');
  await page.getByLabel('Credit hours').fill('4');
  await page.getByRole('dialog').getByRole('button', { name: 'Add course' }).click();
  await expect(page.getByRole('heading', { name: 'Biology' })).toBeVisible();
  await page.getByRole('button', { name: 'Assessment', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Essay');
  await page.getByLabel('Weight %').fill('100');
  await page.getByLabel('Earned', { exact: true }).fill('92');
  await page.getByRole('dialog').getByRole('button', { name: 'Add assessment' }).click();
  await expect(page.getByRole('row', { name: /90%.*Achieved/ })).toBeVisible();

  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Add semester', exact: true }).click();
  await page.getByLabel('Semester name').fill('Semester B');
  await page.getByRole('dialog').getByRole('button', { name: 'Add semester' }).click();
  await expect(page.getByText('No courses in this semester')).toBeVisible();
  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('combobox', { name: 'Semester', exact: true }).selectOption({ label: 'Semester A' });
  if (isMobile) await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('main').getByRole('button', { name: /BIO 101.*Biology/ })).toBeVisible();
  expect(errors).toEqual([]);
});
