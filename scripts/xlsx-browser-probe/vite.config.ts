import { defineConfig } from 'vite'

let strippedProfilingLogs = 0

export default defineConfig({
  base: '/tabelform/',
  plugins: [
    {
      name: 'tabelform-strip-read-excel-file-profiling-logs',
      enforce: 'pre',
      transform(code, id) {
        const normalizedId = id.replace(/\\/g, '/')
        if (!normalizedId.includes('/read-excel-file/') || !normalizedId.includes('checkpoint.js')) return null
        const matches = code.match(/console\.log\s*\(/g) ?? []
        if (matches.length === 0) return null
        strippedProfilingLogs += matches.length
        return {
          code: code.replace(/console\.log\s*\([^\r\n]*\);?/g, 'void 0;'),
          map: null,
        }
      },
      buildEnd() {
        if (strippedProfilingLogs < 2) {
          this.error('Expected to remove the two gated read-excel-file profiling logs; no matching source was transformed.')
        }
      },
    },
  ],
})
