import { Route, Routes } from 'react-router-dom'

import { Home } from './Home'
import { NotFound } from './NotFound'

export function App() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-6 px-6 py-16">
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </main>
  )
}
