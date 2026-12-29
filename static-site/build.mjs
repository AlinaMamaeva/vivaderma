import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {mkdtemp,readFile,writeFile,cp,mkdir,rm,lstat} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {compile} from './compile.mjs'
import {packageRelease,publicFiles} from '../scripts/package-release.mjs'

assert(!Object.keys(process.env).some(k=>/^(VITE_|DATABASE_URL|ADMIN_MFA_KEY|OPERATIONS_TOKEN|STRIPE_|OPENAI_|TWILIO_)/.test(k)))
assert(!await lstat('site').catch(e=>{if(e.code!=='ENOENT')throw e}))
const work=await mkdtemp(tmpdir()+'/vd-site-')
try {
  await compile('catalogue',work+'/snapshot')
  const {products,treatments,images}=JSON.parse(await readFile(work+'/snapshot/snapshot.json'))
  const media={}, files=new Map()
  for(const [key,data] of Object.entries(images)){
    const bytes=Buffer.from(data,'base64')
    const path='/media/'+createHash('sha256').update(bytes).digest('hex')+'.webp'
    media[key]=path
    files.set(path,bytes)
  }
  const adapter=resolve('static-site/public.js')
  const bundle = server => build({configFile:false,envDir:false,mode:'production',publicDir:false,
    define:{'import.meta.env.STATIC_INFORMATIONAL':'true'},
    ssr:{noExternal:true},
    build:server ? {ssr:'static-site/render.jsx',outDir:work+'/renderer',emptyOutDir:true,
      rollupOptions:{output:{entryFileNames:'render.mjs'}}} : {emptyOutDir:true,outDir:work+'/input/dist',sourcemap:false},plugins:[react(),{
      name:'public-files-only',enforce:'pre',
      transformIndexHtml:{order:'pre',handler:html=>html.replace('/src/main.tsx','/static-site/main.jsx')},
      resolveId(id){
        if(id==='virtual:catalogue') return '\0catalogue'
        if(id==="./ContactModal") return adapter
        if(/\/(context\/(ReleaseContext|AuthContext)|hooks\/useCart|services\/api\/(shop|clinicManagement|client|callbacks|clinicHours)|components\/(ContactModal|AddToCart))$/.test(id)) return adapter
      },
      load(id){
        if(id==='\0catalogue')return 'export const {products,treatments,media}='+JSON.stringify({products,treatments,media})
        if(/\/src\/(services\/api\/|context\/AuthContext|pages\/(admin\/|account\/|PolicyDrafts|Checkout|BookingPage|AuthPage))/.test(id)) throw Error('Unexpected private dependency '+id)
      }
    }]})
  await bundle(false)
  await bundle(true)
  const {render,urls,base} = await import(pathToFileURL(work+'/renderer/render.mjs').href)
  for (const file of publicFiles) {
    assert((await lstat('public/'+file)).isFile())
    for (const dir of ['public','dist']) {
      const to=work+'/input/'+dir+'/'
      await mkdir(to+'diplomas',{recursive:true})
      await cp('public/'+file,to+file,{errorOnExist:true,force:false})
    }
  }
  await packageRelease(work+'/input',work+'/pack',{webOnly:true})
  const root=work+'/pack/web'
  const html=await readFile(root+'/index.html','utf8')
  assert(!html.includes('/src/'))
  await writeFile(root+'/index.html',render(html,'/'))
  await writeFile(root+'/robots.txt',`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`)
  await writeFile(root+'/sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url=>`  <url><loc>${url}</loc></url>`).join('\n')}
</urlset>\n`)
  await cp('static-site/viva-derma.jpg',root+'/viva-derma.jpg')
  for(const route of ['about','about-angura','acne-program','contact','our-partners','treatments','shop','website-information','diplomas','cart','checkout','privacy-policy','terms-and-conditions',...products.map(p=>'shop/'+p.slug)]){
    await mkdir(root+'/'+route,{recursive:true})
    await writeFile(root+'/'+route+'/index.html',render(html,'/'+route),{flag:'wx'})
  }
  await mkdir(root+'/sms-opt-in')
  await cp('static-site/sms-opt-in.html',root+'/sms-opt-in/index.html')
  await cp('static-site/sms-opt-in.css',root+'/sms-opt-in/proof.css')
  await writeFile(root+'/404.html',render(html,'/404'))
  await mkdir(root+'/media')
  for(const [path,bytes] of files) await writeFile(root+path,bytes)
  await cp(root,'site',{recursive:true,errorOnExist:true,force:false})
} finally {
  await rm(work,{recursive:true,force:true})
}
