import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./e2e',
  use:{trace:'retain-on-failure'},
  webServer:{command:'pnpm demo',url:'http://127.0.0.1:4002',reuseExistingServer:!process.env.CI,timeout:90000}
});
