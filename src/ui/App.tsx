import { Route, Routes } from 'react-router-dom'

import { Home } from './Home'
import { ImportPage } from './ImportPage'
import { ImportSessionProvider } from './import-session'
import { NotFound } from './NotFound'

export function App() {
  return (
    // The session outlives the route so a picked file survives navigation between
    // the import screen and home.
    <ImportSessionProvider>
      <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-6 px-6 py-16">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
    </ImportSessionProvider>
  )
}
