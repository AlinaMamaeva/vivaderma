import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const port=Number(process.argv[2]),fixture=process.argv[3].startsWith('fixture')
assert(port>1024 && port!==5173 && port!==3002)
const origin='http://127.0.0.1:'+port
const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking','--no-proxy-server']})
try {
 for(const width of [1440,1280,1024,820,390]){
  const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'})
  const errors=[]
  try {
   await ctx.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url())
    if(u.origin!==origin||req.method()!=='GET'||u.pathname.startsWith('/api/')||['xhr','fetch'].includes(req.resourceType())){
      errors.push('Unexpected network request '+req.resourceType());return r.abort()
    }
    return r.continue()
   })
   const p=await ctx.newPage()
   p.setDefaultTimeout(4500)
   p.on('pageerror',e=>errors.push(e.message))
   p.on('console',m=>{if(/content security policy|refused to/i.test(m.text()))errors.push(m.text().slice(0,140))})
   p.on('response',r=>{if(r.status()>=400&&r.request().resourceType()!=='document')errors.push(new URL(r.url()).pathname)})
   const pages=fixture?[['/shop','Fictional cleanser 1'],['/shop/fictional-cleanser-1','Fictional cleanser 1'],['/treatments','All Treatments']]:
   [['/','Skincare with a Personal Touch'],['/about','Hi, I’m Angura.'],['/about-angura','Hi, I’m Angura.'],['/diplomas','Diplomas & Certificates'],['/our-partners','Our Partners'],['/contact','Contact Us'],['/website-information','Website information'],['/treatments','All Treatments'],['/acne-program','Acne Program'],['/shop','No products available yet'],['/cart','Online purchasing is unavailable'],['/checkout','Online purchasing is unavailable'],['/account','Page unavailable',404],['/admin','Page unavailable',404],['/privacy-policy','Privacy Policy'],['/terms-and-conditions','Terms and Conditions']]
   for(const [path,title,status=200] of pages){
    const res=await p.goto(origin+path)
    assert.equal(res.status(),status,path)
    await p.getByRole('heading',{name:title,exact:true}).first().waitFor()
    assert.deepEqual(await p.locator('#account-links a, header > div > a[href$="/book-appointment"]').evaluateAll(links=>links.map(a=>a.href).sort()),
      ['account','book-appointment','login','register'].map(path=>'https://portal.vivadermaclinic.com/'+path))
    if(path==='/treatments'){
      await p.getByText('Pore-Clearing Facial',{exact:true}).waitFor()
      assert.equal(await p.locator('main article').count(),4)
      await p.locator('main summary').first().click()
      if(fixture)await p.locator('main img').first().evaluate(i=>i.decode())
    }
    if(path==='/shop'&&fixture){
      await p.getByRole('button',{name:'Next',exact:true}).click()
      await p.getByText('Fictional cleanser 15',{exact:true}).first().waitFor()
      await p.getByRole('searchbox').fill('nonexistent')
      await p.getByText('No matching products').waitFor()
      await p.getByRole('searchbox').fill('Cleanser 15')
      await p.getByText('Fictional cleanser 15',{exact:true}).first().waitFor()
      await p.getByRole('searchbox').fill('')
      await p.locator('select').first().selectOption({label:'Sample'})
      await p.locator('select').last().selectOption('price-desc')
      await p.getByText('Fictional cleanser 15',{exact:true}).first().waitFor()
    }
    if(path.startsWith('/shop/')){
      await p.getByText('$12.95',{exact:false}).first().waitFor()
      await p.locator('main img').first().evaluate(i=>i.decode())
      await p.getByRole('button',{name:/Enlarge image/}).click()
      await p.getByRole('button',{name:'Close image preview'}).click()
    }
    assert.equal(await p.locator('form,input[type=password],iframe,button:has-text("Add to cart")').count(),0,path)
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),path+' overflow '+width)
    assert.deepEqual(await p.locator('footer nav[aria-label="Legal"] a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),['/privacy-policy','/terms-and-conditions'])
    if(path==='/privacy-policy'||path==='/terms-and-conditions') {
      assert.equal(await p.locator('main a[href^="mailto:"]').count(),1)
      assert.equal(await p.locator('main').getByText(/draft|unconfirmed|pending approval/i).count(),0)
    }
    assert.deepEqual(errors,[])
   }
   console.log(process.argv[3],width,pages.length,'routes pass')
  } finally {await ctx.close()}
 }
} finally {await browser.close()}
