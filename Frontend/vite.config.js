import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/app/' : '/',
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'react-router-dom', 'zustand'],
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react/jsx-dev-runtime', 'zustand'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('aframe')) {
              return 'vendor-aframe';
            }
            if (id.includes('leaflet')) {
              return 'vendor-leaflet';
            }
            if (id.includes('firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('recharts')) {
              return 'vendor-charts';
            }
            return 'vendor-core';
          }
        }
      }
    },
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/pollar-sdk': {
        target: 'https://sdk.api.pollar.xyz',
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/pollar-sdk/, ''),
        headers: {
          origin: 'http://localhost:5174',
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
}))
