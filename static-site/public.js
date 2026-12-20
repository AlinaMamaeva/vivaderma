import {products, treatments, media} from 'virtual:catalogue'
const unavailable = () => {throw Error('Unavailable on this site')}
export const usePublicRelease = () => true
export const useAuth = unavailable, dashboardPath = unavailable, useCart = unavailable
export const AddToCart = unavailable, ContactModal = unavailable, submitCallback = unavailable
export const getClinicHours = unavailable, clinicHoursKey = ['unavailable']
export const isRateLimitError = () => false
export const getCatalog = async program => program === 'acne' ? treatments.filter(t=>t.category?.acneProgram) : treatments
export const treatmentImageUrl = id => media['/api/treatments/'+id+'/image']
export const productImageUrl = image => media['/api/shop/images/'+image.id]
export const shopPageSize = 12, publicShopKey = ['shop']
export const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
export async function getProductCategories(admin) {
  if(admin) unavailable()
  return [...new Map(products.map(p=>[p.category.id,p.category])).values()].sort((a,b)=>a.name.localeCompare(b.name,'en'))
}
export async function getProducts({page=1,search='',categoryId,sort}) {
  const term=search.trim().toLowerCase()
  const list=products.filter(p=>(!categoryId || p.category.id===categoryId) &&
    [p.name,p.brand].some(s=>s.toLowerCase().includes(term)))
  if(sort==='newest') list.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))
  if(sort==='price-asc'||sort==='price-desc') list.sort((a,b)=>(a.priceCents-b.priceCents)*(sort==='price-asc'?1:-1))
  return {items:list.slice((page-1)*shopPageSize,page*shopPageSize),total:list.length,
    featured:!term&&!categoryId&&page===1&&sort==='display'?list.filter(p=>p.featured).slice(0,4):[]}
}
export async function getProduct(slug) {
  const product=products.find(p=>p.slug===slug)
  if(!product) unavailable()
  return {product,related:products.filter(p=>p!==product&&p.category.id===product.category.id).slice(0,4)}
}
