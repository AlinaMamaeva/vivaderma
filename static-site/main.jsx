import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { PublicSite } from './PublicSite'

const root = document.getElementById('root')
const app = <BrowserRouter><PublicSite /></BrowserRouter>
if (root.hasChildNodes()) hydrateRoot(root, app)
else {
  document.querySelectorAll('[data-fallback]').forEach(tag => tag.remove())
  createRoot(root).render(app)
}
