/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // .env lives at the repo root so web, mobile and CI share one template
  envDir: '../..',
  test: { setupFiles: ['./src/test/setup.ts'], environment: 'jsdom', globals: false, restoreMocks: true },
})
