import { clinicContact } from '../src/clinicContact'
import { treatments } from 'virtual:catalogue'

export const origin = 'https://vivadermaclinic.com'
export const pages = new Map([
  ['/', ['Customized Facials & Skincare in New York | Viva Derma', 'Explore customized facials and acne-focused skincare with Angura, a licensed esthetician at Viva Derma in New York. View services and request an appointment.']],
  ['/about-angura', ['Meet Angura, Licensed Esthetician | Viva Derma', 'Learn about Angura’s training in New York City and her approach to caring for acne-prone and sensitive skin with practical daily routines.']],
  ['/treatments', ['Facials & Skincare Services in New York | Viva Derma', 'Compare customized and pore-clearing facials and acne consultations at Viva Derma. See service descriptions, appointment lengths and available prices.']],
  ['/acne-program', ['Acne-Focused Skincare & Consultations | Viva Derma', 'Explore Viva Derma’s acne-focused skincare services in New York, including an in-person consultation and facial. Check current appointment availability.']],
  ['/contact', ['Contact Viva Derma | New York Skincare', 'Contact Viva Derma by phone or email for help with skincare services, products or appointment requests in New York.']],
  ['/diplomas', ['Angura’s Esthetics Training & Certificates | Viva Derma', 'View Angura’s esthetics diploma and certificates in skincare, microdermabrasion, makeup artistry and related training.']],
  ['/our-partners', ['Our Skincare Partner | Viva Derma', 'Meet Face Reality, Viva Derma’s skincare partner, and visit its official website to learn about its skincare products.']],
  ['/privacy-policy', ['Privacy Policy | Viva Derma', 'Read how Viva Derma handles website visits, account details and appointment requests, and how to ask about your personal information.']],
  ['/terms-and-conditions', ['Terms, Booking & Cancellation Policy | Viva Derma', 'Review Viva Derma’s website terms, appointment request process, confirmation steps and cancellation policy.']],
])

const brand = 'Viva Derma'
const image = origin + '/viva-derma.jpg'
const alt = 'Angura beside the Viva Derma wordmark and Skincare with a Personal Touch'
const organization = {
  '@type': 'Organization', '@id': origin + '/#organization', name: brand, legalName: 'VIVA DERMA LLC',
  url: origin + '/', telephone: clinicContact.phone, email: clinicContact.email, sameAs: [clinicContact.instagramUrl],
}
const provider = { '@id': organization['@id'] }

export function Metadata({ path }) {
  const page = pages.get(path)
  if (!page) return <>
    <title>{path === "/shop" ? "Shop Skincare | Viva Derma" : "Website Information | Viva Derma"}</title>
    <meta name="robots" content="noindex,follow" />
    {path === '/about' && <link rel="canonical" href={origin + '/about-angura'} />}
  </>
  const [title, description] = page
  const url = origin + path
  const graph = [organization]
  if (path === '/') graph.push({ '@type': 'WebSite', name: brand, url, publisher: provider })
  if (path === '/treatments' || path === '/acne-program') {
    for (const service of treatments) {
      if (path === '/treatments' || service.category?.acneProgram)
        graph.push({ '@type': 'Service', name: service.name, provider, url })
    }
  }
  const tags = { type:'website', site_name:brand, url, title, description, image,
    'image:width':'1200', 'image:height':'630', 'image:alt':alt }
  return <>
    <title>{title}</title>
    <meta name="description" content={description} />
    <link rel="canonical" href={url} />
    {Object.entries(tags).map(([key,value]) => <meta key={key} property={'og:'+key} content={value} />)}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={title} />
    <meta name="twitter:description" content={description} />
    <meta name="twitter:image" content={image} />
    <meta name="twitter:image:alt" content={alt} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:
      JSON.stringify({'@context':'https://schema.org','@graph':graph}).replaceAll('<','\\u003c')
    }} />
  </>
}
