import { defineConfig } from 'vite'

export default defineConfig({
  base: '/tabelform/',
  plugins: [
    {
      name: 'tabelform-strip-read-excel-file-profiling-logs',
      enforce: 'pre',
      transform(code, id) {
        const normalizedId = id.replace(/\\\\/g, '/')
        if (!normalizedId.endsWith('/read-excel-file/source/utility/checkpoint.js')) return null
        return {
          code: code.replace(/^\\s*console\\.log\\([^;]*\\);?\\s*$/gm, ''),
          map: null,
        }
      },
    },
  ],
})
