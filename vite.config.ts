import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  server: {
    proxy: {
      '/api/gstin': {
        target: 'https://www.gstinapi.in',
        changeOrigin: true,
        rewrite: (path) => {
          const url = new URL(path, 'http://localhost');
          const gstin = url.searchParams.get('gstin');
          return `/v1/gstin/${gstin}`;
        },
        headers: {
          'x-api-key': 'gak_5fb6429f13c54e27b61584c5190bc25b'
        }
      }
    }
  }
})
