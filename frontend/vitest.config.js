import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// npm test        -> logjika dhe përbërësit (pa databazë)
// npm run test:db -> migrimet, RLS dhe llogaritjet në një PostgreSQL të izoluar
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  test:
    mode === 'db'
      ? { include: ['tests/db/**/*.test.js'], globalSetup: ['tests/db/global-setup.mjs'], testTimeout: 30000, hookTimeout: 60000 }
      : { include: ['src/**/*.test.{js,jsx}', 'tests/unit/**/*.test.js'], environment: 'node' }
}));
