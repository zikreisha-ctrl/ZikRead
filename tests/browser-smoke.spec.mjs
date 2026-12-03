import { expect, test } from '@playwright/test';

test('the browser can interact with a responsive page', async ({ page }) => {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>main { max-width: 38rem; margin: auto; padding: 1rem; }</style>
    <main>
      <h1>Study app browser fixture</h1>
      <button type="button">Start review</button>
      <p role="status"></p>
    </main>
    <script>
      document.querySelector('button').addEventListener('click', () => {
        document.querySelector('[role="status"]').textContent = 'Review started';
      });
    </script>
  `);

  const button = page.getByRole('button', { name: 'Start review' });
  await button.click();
  await expect(page.getByRole('status')).toHaveText('Review started');
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});
