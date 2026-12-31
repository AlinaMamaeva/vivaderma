import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router'
import { PublicSite } from './PublicSite'
import { pages, origin } from './seo'

export const urls = [...pages.keys()].map(path => origin + path)
export const base = origin

export function render(template, path) {
  if (!pages.has(path)) {
    const alias = path === '/about' ? '<link data-fallback rel="canonical" href="'+origin+'/about-angura">' : ''
    return template.replace('<title>Viva Derma</title>',
      '<title data-fallback>Viva Derma</title><meta data-fallback name="robots" content="noindex,follow">'+alias)
  }
  // React 19 hoists head elements and resource hints ahead of the site header.
  const markup = renderToString(<StaticRouter location={path}><PublicSite /></StaticRouter>)
  // Keep the optional announcement link inside the hydrated root.
  const start = markup.search(/<(?:a|header)\b/)
  if (start < 0 || !markup.slice(0,start).includes('<title>')) throw Error('Missing page header: '+path)
  return template.replace('<title>Viva Derma</title>', () => markup.slice(0,start))
    .replace('<div id="root"></div>', () => '<div id="root">'+markup.slice(start)+'</div>')
}
