import { Route, Routes } from 'react-router-dom'

import { CleanPage } from './CleanPage'
import { CleaningSessionProvider } from './cleaning-session'
import { ComputeEngineProvider } from './compute/ComputeEngineProvider'
import { Home } from './Home'
import { ImportPage } from './ImportPage'
import { ImportSessionProvider } from './import-session'
import { NotFound } from './NotFound'
import { RecipesPage } from './RecipesPage'
import { RecipeStoreProvider } from './recipes/RecipeStoreProvider'
import { ReplayPage } from './replay/ReplayPage'

export function App() {
  return (
    // The session outlives the route so a picked file survives navigation between
    // the import screen and home.
    <RecipeStoreProvider>
      <ComputeEngineProvider>
        <ImportSessionProvider>
          <CleaningSessionProvider>
            <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-6 px-6 py-16">
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/import" element={<ImportPage />} />
                <Route path="/clean" element={<CleanPage />} />
                <Route path="/recipes" element={<RecipesPage />} />
                <Route path="/replay/:recipeId" element={<ReplayPage />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </main>
          </CleaningSessionProvider>
        </ImportSessionProvider>
      </ComputeEngineProvider>
    </RecipeStoreProvider>
  )
}
