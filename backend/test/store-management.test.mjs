import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'

// No database, workers, provider credentials or real network services.
assert.ok(!existsSync('backend/.env'), 'Run from a clean checkout without backend/.env')
for (const name of Object.keys(process.env)) if (name !== 'PATH') delete process.env[name]
const origin = 'https://portal.vivadermaclinic.com'
Object.assign(process.env, {
  NODE_ENV:'production', DATABASE_URL:'postgresql://test@127.0.0.1:1/unused?sslmode=verify-full',
  PATIENT_BOOKING_ONLY:'true', STORE_ADMIN_ENABLED:'true', PRODUCT_IMAGE_DIR:'/var/data/vivaderma/products',
  SMS_WORKER_ENABLED:'false', PRIVATE_PHOTO_WRITES:'paused', AUTH_COOKIE_SECURE:'true', DATABASE_POOL_MAX:'3',
  CORS_ORIGINS:origin, ACCOUNT_EMAIL_ORIGIN:origin, CLINIC_TIME_ZONE:'America/New_York',
  ACCOUNT_EMAIL_FROM:'noreply@mail.vivadermaclinic.com', ACCOUNT_EMAIL_PROVIDER:'resend',
  ACCOUNT_EMAIL_APPROVED:'true', ACCOUNT_RESEND_API_KEY:'synthetic-no-network', RESEND_DAILY_LIMIT:'1',
})
for (const name of ['ADMIN_MFA_KEY','AUTH_JWT_SECRET','RATE_LIMIT_SECRET','ACCOUNT_EMAIL_SECRET'])
  process.env[name] = randomBytes(32).toString('hex')
const { prisma } = await import('../dist/config/database.js')
const { storeDefaults, pickupNotice } = await import('../dist/services/store-delivery.js')
const { shippingDraft } = await import('../dist/schemas/orders.js')
const { checkoutOptions, reviewOrder, customerOrder } = await import('../dist/services/orders.js')
const { stripeConfiguration } = await import('../dist/config/stripe.js')
const address = { street:'99 Private Example St', city:'Fiction', apartment:'', state:'NY', zip:'10001' }

test('approved defaults, address requirement, saved prices and threshold', async () => {
  const settings = storeDefaults()
  assert.equal(settings.regions.length,48)
  assert.ok(['AK','HI','DC'].every(x=>!settings.regions.includes(x)))
  assert.equal(shippingDraft.safeParse({...settings,pickupEnabled:true}).success,false)
  prisma.shippingSettings.findUnique = async () => null
  assert.deepEqual(await checkoutOptions(), { shippingEnabled:true,pickupEnabled:false,flatRateCents:799,freeThresholdCents:20000,development:false })
  let price = 19999
  const tx = {
    shippingSettings:{findUnique:async()=>settings}, cart:{findUnique:async()=>({id:'cart'})},
    cartItem:{findMany:async()=>[{quantity:1,product:{id:'item',priceCents:price,status:'ACTIVE',stock:2}}]},
    inventoryReservation:{groupBy:async()=>[]},
  }
  prisma.$transaction = fn => fn(tx)
  const review = (method='SHIPPING')=>reviewOrder({userId:'fixture'}, {method,address:method==='PICKUP'?null:address})
  assert.equal((await review('PICKUP')).shippingCents,null)
  assert.equal((await review()).shippingCents,799)
  price=20000
  assert.equal((await review()).shippingCents,0)
  Object.assign(settings,{flatRateCents:500,freeThresholdCents:null,pickupEnabled:true,pickupAddress:address,pickupInstructions:'Private note'})
  assert.equal((await review()).shippingCents,500)
  const pickup=await review('PICKUP')
  assert.equal(pickup.shippingCents,0)
  assert.deepEqual(pickup.pickup,{instructions:pickupNotice})
  assert.doesNotMatch(JSON.stringify(pickup),/Private/)
  assert.equal(pickup.reviewed,null)
})

test('historical pickup stays private and shipping remains visible to the owner', async () => {
  let method='PICKUP'
  prisma.order.findFirst=async ({where})=>{
    assert.deepEqual(where,{id:'test',userId:'buyer'})
    return {method,address,pickupInstructions:'Private note'}
  }
  const order=await customerOrder('test','buyer')
  assert.equal(order.address,null)
  assert.equal(order.pickupInstructions,pickupNotice)
  method='SHIPPING'
  assert.deepEqual((await customerOrder('test','buyer')).address,address)
})

test('management mode leaves all customer commerce and payment routes closed', async t => {
  assert.equal(stripeConfiguration().configured,false)
  assert.equal(stripeConfiguration().enabled,false)
  const {app}=await import('../dist/app.js')
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const request=(path,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method})
  assert.deepEqual(await (await request('site-mode')).json(),{storeAdmin:true,bookingPreview:true,publicOnly:false})
  for (const path of ['shop/products','cart','orders','checkout/options','admin/orders'])
    assert.equal((await request(path)).status,404,path)
  for (const path of ['checkout/review','stripe/sessions','stripe/webhook'])
    assert.equal((await request(path,'POST')).status,404,path)
})

test('owner can manage the store, pickup settings remain owner-only and audited', async () => {
  const {gate}=await import('../dist/middleware/staff.js')
  const events=[]
  prisma.accessEvent.create=async ({data})=>events.push(data.outcome)
  for(const [method,path] of [['GET','/shop/products'],['POST','/shop/products'],['PUT','/shop/products/fixture'],
    ['POST','/shop/products/fixture/images'],['POST','/shop/products/fixture/inventory'],['GET','/settings/shipping'],['PUT','/settings/shipping']]){
    const req={baseUrl:'/api/admin',method,path}
    const response=staffRole=>({locals:{user:{id:'fiction',role:'ADMIN',staffRole}},getHeader:()=>undefined,once:()=>{}})
    let allowed=false
    await gate(req,response('OWNER'),()=>{allowed=true})
    assert.ok(allowed)
    assert.equal(events.at(-1),'AUTHORIZED')
    await assert.rejects(gate(req,response(path.startsWith('/settings')?'SHOP_MANAGER':'RECEPTIONIST'),()=>{}))
    assert.equal(events.at(-1),'DENIED')
  }
})
