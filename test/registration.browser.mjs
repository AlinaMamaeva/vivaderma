// Builds are served from intercepted local files; no live email or API calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = 'http://127.0.0.1:48576'
const valid = 'a'.repeat(43)
const expired = 'b'.repeat(43)
const generic = 'If this address can receive account email, we will send instructions to continue.'
const user = { id: 'fixture-user', fullName: 'Fictional Patient', email:'unused@example.test',
  role:'PATIENT', emailVerifiedAt:'2026-12-18T12:00:00.000Z' }

for(const width of [1440,820,390])test('verified registration flow at '+width+' px',async t=>{
  const browser=await chromium.launch({channel:'chrome'})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block'})
  const requests=[],verifications=[],completions=[]
  let signed=false, throttled=false
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin)return route.abort()
    const path=url.pathname
    if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:await readFile('dist/index.html')})
    if(/^\/assets\/[\w.-]+\.(js|css)$/.test(path))return route.fulfill({path:'dist'+path})
    if(path==='/api/site-mode')return route.fulfill({json:{publicOnly:false}})
    if(path==='/api/auth/me')return signed?route.fulfill({json:{user}}):route.fulfill({status:401,json:{error:{code:'AUTH_REQUIRED'}}})
    if(path==='/api/auth/register'){
      const data=route.request().postDataJSON();requests.push(data)
      if(throttled){throttled=false;return route.fulfill({status:429,json:{error:{code:'RATE_LIMIT',message:'Too many requests. Please wait and try again.'}}})}
      return route.fulfill({status:202,json:{message:generic}})
    }
    if(path==='/api/auth/register/verify'){
      const data=route.request().postDataJSON();verifications.push(data)
      return data.token===valid?route.fulfill({status:204}):route.fulfill({status:400,json:{error:{code:'ACCOUNT_LINK_INVALID'}}})
    }
    if(path==='/api/auth/register/complete'){
      const data=route.request().postDataJSON();completions.push(data)
      if(data.token!==valid)return route.fulfill({status:400,json:{error:{code:'ACCOUNT_LINK_INVALID'}}})
      signed=true;return route.fulfill({status:201,json:{user}})
    }
    if(path==='/api/clinic/hours')return route.fulfill({json:{weekly:[]}})
    if(path==='/api/account/profile')return route.fulfill({json:{id:'fixture-profile',fullName:user.fullName,email:user.email}})
    if(path.startsWith('/api/account/')||path==='/api/notifications')return route.fulfill({json:[]})
    return route.fulfill({json:{}})
  })
  const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1))
  await page.goto(origin+'/register')
  await page.getByRole('heading',{name:'Create an account'}).waitFor()
  assert.equal(await page.locator('input[type=password]').count(),0)
  await noOverflow()
  await page.locator('section[aria-labelledby=auth-heading]').getByLabel('Email address').fill('known@example.test')
  await page.getByRole('button',{name:'Continue',exact:true}).click()
  await page.getByRole('heading',{name:'Check your email'}).waitFor()
  await page.getByRole('status').filter({hasText:'If this address'}).waitFor()
  assert.deepEqual(requests[0],{email:'known@example.test'})
  assert.equal(signed,false)
  await noOverflow()
  throttled=true
  await page.getByRole('button',{name:'Request another email'}).click()
  await page.getByRole('alert').filter({hasText:'Too many requests'}).waitFor()
  await page.getByRole('button',{name:'Request another email'}).click()
  await page.getByRole('alert').filter({hasText:'Too many requests'}).waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Use a different email'}).click()
  await page.locator('section[aria-labelledby=auth-heading]').getByLabel('Email address').fill('unused@example.test')
  await page.getByRole('button',{name:'Continue',exact:true}).click()
  await page.getByRole('heading',{name:'Check your email'}).waitFor()
  assert.deepEqual(requests,[{email:'known@example.test'},{email:'known@example.test'},{email:'known@example.test'},{email:'unused@example.test'}])
  await page.goto(origin+'/complete-registration#token='+expired)
  await page.getByRole('alert').filter({hasText:'registration link has expired'}).waitFor()
  assert.equal(await page.locator('input[type=password]').count(),0)
  assert.equal(await page.getByRole('link',{name:'Request a new link'}).count(),1)
  await noOverflow()
  await page.goto(origin+'/complete-registration#token=invalid')
  await page.getByRole('alert').filter({hasText:'registration link has expired'}).waitFor()
  await page.goto(origin+'/complete-registration#token='+valid)
  await page.getByRole('heading',{name:'Complete your account'}).waitFor()
  await page.locator('section[aria-labelledby=security-link-title]').getByLabel('Full name').waitFor()
  assert.equal(new URL(page.url()).hash,'')
  assert.ok(verifications.some(x=>x.token===valid))
  await noOverflow()
  await page.locator('section[aria-labelledby=security-link-title]').getByLabel('Full name').fill('Fictional Patient')
  await page.locator('section[aria-labelledby=security-link-title]').getByLabel('Password',{exact:true}).fill('Fictional-password-2026')
  await page.locator('section[aria-labelledby=security-link-title]').getByLabel('Confirm password',{exact:true}).fill('Wrong-password-2026')
  await page.getByRole('button',{name:'Create account'}).click()
  await page.getByRole('alert').filter({hasText:'passwords must match'}).waitFor()
  assert.equal(completions.length,0)
  await page.locator('section[aria-labelledby=security-link-title]').getByLabel('Confirm password',{exact:true}).fill('Fictional-password-2026')
  await page.getByRole('button',{name:'Create account'}).click()
  await page.waitForURL('**/account',{timeout:10000})
  assert.equal(completions.length,1)
  assert.deepEqual(completions[0],{token:valid,fullName:'Fictional Patient',password:'Fictional-password-2026'})
  assert.equal(signed,true)
})
