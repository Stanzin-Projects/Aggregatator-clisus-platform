import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// Block right-click (context menu) on images across the whole site.
// Uses a capture listener so it fires before any per-element handlers.
document.addEventListener(
  'contextmenu',
  (e) => {
    if (e.target instanceof HTMLImageElement) e.preventDefault()
  },
  true,
)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
