import { defineConfig } from 'vite'

function stripReadExcelFileProfilingLogs() {
  return {
    name: 'tabelform-strip-read-excel-file-profiling-logs',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const normalizedId = id.replace(/\\/g, '/')
      if (!normalizedId.includes('/read-excel-file/') || !normalizedId.includes('checkpoint.js')) return null
      return {
        code: code.replace(/console\.log\s*\([^\r\n]*\);?/g, 'void 0;'),
        map: null,
      }
    },
    renderChunk(code: string, chunk: { modules: Record<string, unknown> }) {
      const containsReadExcelFile = Object.keys(chunk.modules).some((id) => id.includes('/read-excel-file/'))
      if (!containsReadExcelFile) return null
      return {
        code: code.replace(/console\.log\([^)]*\)/g, 'void 0'),
        map: null,
      }
    },
  }
}

export default defineConfig({
  base: '/tabelform/',
  plugins: [stripReadExcelFileProfilingLogs()],
  worker: {
    plugins: () => [stripReadExcelFileProfilingLogs()],
  },
})
