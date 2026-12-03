import './fonts.css'
import './index.css'
import './tokens.css'
import './flow.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { prefetchOnIdle } from './prefetch'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

prefetchOnIdle()
void import('./clientLog').then((m) => m.startClientLog())
