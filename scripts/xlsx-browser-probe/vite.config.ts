import { defineConfig } from 'vite'

export default defineConfig({
  base: '/tabelform/',
  plugins: [
    {
      name: 'tabelform-strip-read-excel-file-profiling-logs',
      enforce: 'pre',
      transform(code, id) {
        const normalizedId = id.replace(/\\/g, '/')
        if (!normalizedId.includes('/read-excel-file/') || !normalizedId.includes('checkpoint.js')) return null
        return {
          code: code.replace(/console\.log\s*\([^\r\n]*\);?/g, 'void 0;'),
          map: null,
        }
      },
    },
  ],
})
