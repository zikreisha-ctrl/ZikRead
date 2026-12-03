import { defineConfig, devices } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const baseURL = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests',
  forbidOnly: Boolean(process.env.CI),
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:4173/test-supabase',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'playwright-fixture-key',
    },
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 }, defaultBrowserType: 'chromium' },
    },
  ],
});
