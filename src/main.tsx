import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { legacyHashDestination } from './routing'
import './index.css'

const basename = import.meta.env.BASE_URL.replace(/\/$/, '')
// Migrate saved HashRouter links before BrowserRouter reads the location.
const destination = legacyHashDestination(window.location, basename)
if (destination) window.history.replaceState(window.history.state, '', destination)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename || '/'}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
// force rebuild Mon Apr 27 13:25:38 CST 2026
