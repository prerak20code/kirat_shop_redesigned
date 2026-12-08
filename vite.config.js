import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR !== 'true',
  },
  // Relative base for production builds (GitHub Pages subpath compatibility),
  // clean root base during local dev server.
  base: command === 'build' ? './' : '/',
}))
