import { createRoot } from 'react-dom/client'
import { Theme } from '@radix-ui/themes'
import { Router } from 'wouter'
import { useHashLocation } from 'wouter/use-hash-location'
import { App } from './App'
import '@radix-ui/themes/styles.css'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <Theme appearance="dark" hasBackground={false}>
    {/* Hash routing: GitHub Pages has no server-side fallback, so a
        browser-history route like /local-0 404s on reload. The hash keeps
        every route on index.html, so reloads and shared links just work. */}
    <Router hook={useHashLocation}>
      <App />
    </Router>
  </Theme>
)
