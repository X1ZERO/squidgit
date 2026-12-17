import './lib/tauriBridge'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { UiProvider } from './lib/ui'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import './styles.css'

document.body.classList.add(`platform-${window.platform}`)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider>
      <App />
    </UiProvider>
  </StrictMode>
)
