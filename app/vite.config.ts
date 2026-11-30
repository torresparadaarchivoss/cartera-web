import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base debe coincidir con el nombre del repositorio en GitHub Pages.
export default defineConfig({
  base: '/cartera-web/',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Librerías grandes en archivos propios: se cachean aparte y no pesan en la primera carga.
        manualChunks: (id) => (id.includes('plotly') ? 'plotly' : id.includes('node_modules/react') ? 'react' : undefined),
      },
    },
  },
})
