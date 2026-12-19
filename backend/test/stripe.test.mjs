import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('hosted checkout, verified Stripe events, refunds, recovery and access control', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://vivaderma.example.test'
  const signing = 'whsec_fictional_' + randomBytes(24).toString('hex')
  Object.assign(process.env, {
    NODE_ENV: 'test', DEV_CHECKOUT_ENABLED: 'true', DEV_TAX_BPS: '750', DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    CORS_ORIGINS: origin, AUTH_COOKIE_SECURE: 'true', AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    STRIPE_PAYMENTS_ENABLED: 'true', STRIPE_LIVE_PAYMENTS_ENABLED: 'false', STRIPE_SECRET_KEY: 'sk_test_fictional',
    STRIPE_WEBHOOK_SECRET: signing, STRIPE_TAX_ENABLED: 'true', STRIPE_PRODUCT_TAX_CODE: 'txcd_99999999',
    STRIPE_FRONTEND_URL: origin,
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma, corePoolMetrics } = await import('../dist/config/database.js')
  const { environment } = await import('../dist/config/environment.js')
  const { stripeClient } = await import('../dist/config/stripe.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { expireReservations } = await import('../dist/services/orders.js')
  const { cleanupExpiredGuestCarts, maintainPayments } = await import('../dist/services/payment-maintenance.js')
  const stripe = stripeClient()
  const sessions = new Map()
  const intent = new Map()
  const refunds = new Map()
  const taxSales = new Map()
  const reversals = new Map()
  let loseSessionResponse = false
  let missingTax = false
  let taxRequest
  let lastSessionPayload
  const office = { line1: '1 Synthetic Market', city: 'Fictional City', state: 'NY', postal_code: '10001', country: 'US' }
  stripe.tax.settings.retrieve = async () => ({ status: missingTax ? 'pending' : 'active', head_office: { address: office } })
  stripe.tax.registrations.list = async () => ({ data: [{ id: 'taxreg_fictional' }] })
  stripe.tax.calculations.create = async (params) => {
    taxRequest = params
    const before = params.line_items.reduce((sum, line) => sum + line.amount, params.shipping_cost?.amount ?? 0)
    const tax = Math.round(before * 0.075)
    return { id: 'taxcalc_fictional_' + randomUUID(), currency: 'usd', tax_amount_inclusive: 0, tax_amount_exclusive: tax,
      amount_total: before + tax, tax_breakdown: [{ taxability_reason: 'standard_rated' }] }
  }
  stripe.tax.transactions.createFromCalculation = async ({ reference }, { idempotencyKey }) => {
    assert.equal(idempotencyKey, 'vd-tax-sale-' + reference)
    if (!taxSales.has(reference)) taxSales.set(reference, { id: 'tax_sale_' + reference })
    return taxSales.get(reference)
  }
  stripe.tax.transactions.createReversal = async (params, { idempotencyKey }) => {
    assert.equal(idempotencyKey, 'vd-tax-refund-' + params.reference)
    reversals.set(params.reference, { id: 'tax_reversal_' + params.reference, params })
    return reversals.get(params.reference)
  }
  stripe.checkout.sessions.create = async (params, { idempotencyKey }) => {
    lastSessionPayload = params
    const id = 'cs_test_' + idempotencyKey.slice('vd-checkout-'.length)
    let item = sessions.get(id)
    if (!item) {
      assert.equal(idempotencyKey, 'vd-checkout-' + params.metadata.orderId)
      assert.deepEqual(params.allowed_payment_method_types, ['card'])
      const paymentId = 'pi_' + params.metadata.orderId
      assert.equal(params.payment_intent_data.metadata.orderId, params.metadata.orderId)
      const total = params.line_items.reduce((sum, line) => sum + line.price_data.unit_amount * line.quantity, 0)
      item = {
        id, status: 'open', payment_status: 'unpaid', currency: 'usd', livemode: false, amount_total: total,
        metadata: params.metadata, client_reference_id: params.client_reference_id, mode: 'payment', payment_intent: paymentId,
        url: 'https://checkout.stripe.com/c/pay/' + id,
      }
      sessions.set(id, item)
      intent.set(paymentId, { id: paymentId, metadata: params.metadata, status: 'requires_payment_method', currency: 'usd', livemode: false, amount: total, amount_received: 0 })
    }
    if (loseSessionResponse) { loseSessionResponse = false; throw new Error('Synthetic network failure after Stripe committed.') }
    return { ...item }
  }
  stripe.checkout.sessions.retrieve = async (id) => ({ ...sessions.get(id) })
  stripe.checkout.sessions.expire = async (id) => {
    const session = sessions.get(id)
    assert.equal(session.status, 'open')
    session.status = 'expired'
    session.url = null
    return { ...session }
  }
  stripe.checkout.sessions.list = (filter) => {
    const data = [...sessions.values()].filter((row) => !filter.payment_intent || row.payment_intent === filter.payment_intent)
    return Object.assign(Promise.resolve({ data }), { async *[Symbol.asyncIterator]() { yield* data } })
  }
  stripe.paymentIntents.retrieve = async (id) => ({ ...intent.get(id) })
  stripe.refunds.create = async (params, { idempotencyKey }) => {
    const id = 're_' + params.metadata.refundId
    assert.equal(idempotencyKey, 'vd-refund-' + params.metadata.refundId)
    if (!refunds.has(id)) refunds.set(id, { id, ...params, currency: 'usd', status: 'pending' })
    return { ...refunds.get(id) }
  }
  stripe.refunds.retrieve = async (id) => ({ ...refunds.get(id) })
  stripe.refunds.list = () => ({ async *[Symbol.asyncIterator]() { yield* refunds.values() } })

  let server
  let base
  function start() {
    server = app.listen(0, '127.0.0.1')
    return once(server, 'listening').then(() => { base = `http://127.0.0.1:${server.address().port}/api` })
  }
  const stop = () => server?.listening ? new Promise((resolve) => server.close(resolve)) : Promise.resolve()
  const tag = randomUUID().slice(0, 8)
  const adminEmail = `pay-admin-${tag}@example.test`
  const patientEmail = `pay-patient-${tag}@example.test`
  const otherEmail = `pay-other-${tag}@example.test`
  const guestEmail = `pay-guest-${tag}@example.test`
  const password = randomBytes(24).toString('hex')
  let adminId
  let product
  let category
  let previousSettings
  const guestCartIds = []
  const request = (path, { method = 'GET', body, cookie, headers } = {}) => fixtureFetch(base + path, {
    method, body: body ? typeof body === 'string' ? body : JSON.stringify(body) : undefined,
    headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
  })
  async function expect(path, status, options) {
    const response = await request(path, options)
    assert.equal(response.status, status, `${options?.method ?? 'GET'} ${path}: ${response.status === status ? '' : await response.text()}`)
    return response
  }
  const json = async (...args) => (await expect(...args)).json()
  const write = (cookie, body, method = 'POST') => ({ cookie, body, method })
  const cookie = (res) => res.headers.getSetCookie()[0].split(';')[0]
  const webhook = (type, object, expected = 200, id = 'evt_' + randomUUID(), invalid = false) => {
    const body = JSON.stringify({ id, type, object: 'event', created: Math.floor(Date.now() / 1000), livemode: false, data: { object } })
    const signature = stripe.webhooks.generateTestHeaderString({ payload: body, secret: invalid ? 'whsec_bad' : signing })
    return expect('/stripe/webhook', expected, { method: 'POST', body, headers: { 'Stripe-Signature': signature } })
  }
  const sessionFor = (id) => sessions.get('cs_test_' + id)
  const paymentFor = (id) => '/stripe/orders/' + id
  const draft = { fullName: 'Fictional Customer', email: guestEmail, phone: '2125550101', instructions: '',
    method: 'SHIPPING', address: { street: '2 Example Lane', apartment: '', city: 'Example Town', state: 'NY', zip: '10002' } }
  const taxReview = (who, checkout = draft) => json('/checkout/review', 200, write(who, checkout))
  const make = (who, checkout, reviewed, idempotencyKey = randomUUID(), status = 201) => json(
    '/stripe/sessions', status, write(who, { checkout, reviewed, idempotencyKey }),
  )
  const success = (id) => {
    const session = sessionFor(id)
    session.status = 'complete'
    session.payment_status = 'paid'
    const card = intent.get(session.payment_intent)
    card.status = 'succeeded'
    card.amount_received = card.amount
    return session
  }

  try {
    await start()
    ;({ id: adminId } = await prisma.user.create({ data: { fullName: 'Fictional Finance Admin', role: 'ADMIN', email: adminEmail, passwordHash: await hashPassword(password) } }))
    const admin = cookie(await expect('/auth/login', 200, write(undefined, { email: adminEmail, password })))
    const register = async (email) => cookie(await expect('/auth/register', 201, write(undefined, { email, password, fullName: 'Fictional Buyer' })))
    const customer = await register(patientEmail)
    const other = await register(otherEmail)
    const guest = cookie(await expect('/cart', 200))
    const settingsPath = '/admin/settings/shipping'
    previousSettings = await json(settingsPath, 200, { cookie: admin })
    await expect(settingsPath, 200, write(admin, {
      shippingEnabled: true, pickupEnabled: true, flatRateCents: 400, freeThresholdCents: null, regions: ['NY'],
      pickupAddress: { street: '3 Fictional Pickup', apartment: '', city: 'Fictional Town', state: 'NJ', zip: '07001' }, pickupInstructions: 'Fictional desk',
    }, 'PUT'))
    category = await prisma.productCategory.create({ data: { name: 'Fictional stripe ' + tag } })
    product = await prisma.product.create({ data: {
      name: 'Synthetic skincare product', brand: 'Fictional brand', sku: 'STRIPE-' + tag, slug: 'stripe-' + tag, categoryId: category.id,
      status: 'ACTIVE', stock: 5, priceCents: 1000, stripeTaxCode: 'txcd_99999998', summary: '', description: '', precautions: '', usage: '', ingredients: '', size: '',
    } })
    const add = (owner, quantity) => expect('/cart/items', 200, write(owner, { quantity, productId: product.id }))
    await add(guest, 2)
    await webhook('checkout.session.completed', {}, 400, undefined, true)
    missingTax = true
    const unavailable = await taxReview(guest)
    assert.equal(unavailable.reviewed, null)
    assert.equal(unavailable.taxCents, null)
    await make(guest, draft, 'a'.repeat(64), undefined, 503)
    missingTax = false
    environment.STRIPE_SECRET_KEY = ''
    assert.equal((await json('/checkout/options', 200)).stripe, undefined)
    await make(guest, draft, 'a'.repeat(64), undefined, 503)
    environment.STRIPE_SECRET_KEY = 'sk_test_fictional'

    const review = await taxReview(guest)
    assert.equal(review.taxCents, 180)
    assert.equal(review.totalCents, 2580)
    assert.equal(taxRequest.shipping_cost.amount, 400)
    assert.equal(taxRequest.customer_details.address.postal_code, '10002')
    assert.equal(taxRequest.ship_from_details.address.line1, office.line1)
    assert.equal(taxRequest.line_items[0].amount, 2000)
    assert.equal(taxRequest.line_items[0].tax_code, 'txcd_99999998')
    const operation = randomUUID()
    loseSessionResponse = true
    const interrupted = await make(guest, draft, review.reviewed, operation)
    assert.equal(interrupted.url, null)
    const record = await prisma.order.findUniqueOrThrow({ where: { id: interrupted.id } })
    guestCartIds.push(record.checkoutCartId)
    const retry = await make(guest, draft, review.reviewed, operation)
    assert.equal(retry.id, interrupted.id)
    assert.ok(retry.url?.startsWith('https://checkout.stripe.com/'))
    assert.ok(!lastSessionPayload.success_url.includes(retry.guestToken))
    const simultaneous = await Promise.all([make(guest, draft, review.reviewed, operation), make(guest, draft, review.reviewed, operation)])
    assert.ok(simultaneous.every(({ id }) => id === retry.id))
    assert.equal(sessions.size, 1)
    await make(guest, draft, review.reviewed, undefined, 409)
    assert.equal((await json(paymentFor(retry.id), 200, { cookie: guest })).order.paymentStatus, 'UNPAID')
    assert.equal((await json('/stripe/pending', 200, { cookie: guest })).id, retry.id)
    assert.equal(await json('/stripe/pending', 200, { cookie: other }), null)
    await expect(paymentFor(retry.id), 404, { cookie: other })
    await expect(paymentFor(retry.id), 200, { cookie: other, headers: { 'X-Order-Access': retry.guestToken } })

    const session = sessionFor(retry.id)
    await webhook('payment_intent.payment_failed', intent.get(session.payment_intent))
    assert.equal((await json(paymentFor(retry.id), 200, { cookie: guest })).order.paymentStatus, 'FAILED')
    const apiInventory = '/admin/shop/products/' + product.id + '/inventory'
    assert.equal((await json(apiInventory, 200, { cookie: admin })).reserved, 2)
    await expect(apiInventory, 409, write(admin, { delta: -4, reason: 'Synthetic shortage' }))
    await add(guest, 1)
    await prisma.$transaction([
      prisma.order.update({ where: { id: retry.id }, data: { expiresAt: new Date(Date.now() - 60_000) } }),
      prisma.inventoryReservation.updateMany({ where: { orderId: retry.id }, data: { expiresAt: new Date(Date.now() - 60_000) } }),
      prisma.cart.update({ where: { id: record.checkoutCartId }, data: { expiresAt: new Date(Date.now() - 10 * 86400_000) } }),
    ])
    assert.equal(await cleanupExpiredGuestCarts(), 0)
    await prisma.cart.update({ where: { id: record.checkoutCartId }, data: { expiresAt: new Date(Date.now() + 86400_000) } })
    assert.equal(await expireReservations(), 0)
    success(retry.id)
    const originalAmount = session.amount_total
    session.amount_total++
    await webhook('checkout.session.completed', session, 503)
    session.amount_total = originalAmount
    const card = intent.get(session.payment_intent)
    card.currency = 'eur'
    await webhook('checkout.session.completed', session, 503)
    card.currency = 'usd'
    assert.equal((await json(apiInventory, 200, { cookie: admin })).stock, 5)
    const completedId = 'evt_' + randomUUID()
    await Promise.all([webhook('checkout.session.completed', session, 200, completedId), webhook('checkout.session.completed', session, 200, completedId), expireReservations()])
    assert.equal(await prisma.processedStripeEvent.count({ where: { id: completedId } }), 1)
    await webhook('checkout.session.expired', { ...session, status: 'expired', payment_status: 'unpaid' })
    assert.equal((await json(paymentFor(retry.id), 200, { cookie: guest })).order.paymentStatus, 'PAID')
    assert.equal((await json(apiInventory, 200, { cookie: admin })).stock, 3)
    assert.equal((await json('/cart', 200, { cookie: guest })).count, 3)
    assert.equal(taxSales.size, 1)

    const refundPath = '/admin/orders/' + retry.id + '/refunds'
    const refund = { cents: 500, reason: 'Fictional partial refund', requestKey: randomUUID() }
    await expect(refundPath, 403, write(customer, refund))
    const duplicated = await Promise.all([json(refundPath, 202, write(admin, refund)), json(refundPath, 202, write(admin, refund))])
    assert.equal(duplicated[0].id, duplicated[1].id)
    assert.equal(refunds.size, 1)
    await expect(refundPath, 409, write(admin, { cents: 2100, reason: 'Too much', requestKey: randomUUID() }))
    const partial = refunds.get('re_' + duplicated[0].id)
    partial.status = 'succeeded'
    await webhook('refund.updated', partial)
    await webhook('refund.created', { ...partial, status: 'pending' })
    let details = await json('/admin/orders/' + retry.id, 200, { cookie: admin })
    assert.equal(details.payment.refundedCents, 500)
    assert.equal(details.paymentStatus, 'PAID')
    const remaining = await json(refundPath, 202, write(admin, { cents: 2080, reason: 'Fictional balance refund', requestKey: randomUUID() }))
    const finalRefund = refunds.get('re_' + remaining.id)
    finalRefund.status = 'succeeded'
    await webhook('refund.updated', finalRefund)
    details = await json('/admin/orders/' + retry.id, 200, { cookie: admin })
    assert.equal(details.paymentStatus, 'REFUNDED')
    assert.equal(details.status, 'CONFIRMED')
    assert.equal(details.payment.refundedCents, 2580)
    assert.equal(reversals.size, 2)
    assert.equal((await json(apiInventory, 200, { cookie: admin })).stock, 3)

    const pickup = { ...draft, email: patientEmail, method: 'PICKUP', address: null }
    await add(customer, 1)
    const pickupReview = await taxReview(customer, pickup)
    assert.equal(pickupReview.shippingCents, 0)
    assert.equal(pickupReview.totalCents, 1075)
    assert.equal(taxRequest.customer_details.address.state, 'NJ')
    assert.equal(taxRequest.ship_from_details.address.state, 'NJ')
    const cancelled = await make(customer, pickup, pickupReview.reviewed)
    await expect(paymentFor(cancelled.id) + '/cancel', 404, write(other, {}))
    await expect(paymentFor(cancelled.id) + '/cancel', 204, write(customer, {}))
    assert.equal((await json(paymentFor(cancelled.id), 200, { cookie: customer })).order.status, 'CANCELLED')
    const remoteExpiry = await make(customer, pickup, (await taxReview(customer, pickup)).reviewed)
    const remoteSession = sessionFor(remoteExpiry.id)
    remoteSession.status = 'expired'
    remoteSession.url = null
    await webhook('checkout.session.expired', remoteSession)
    assert.equal((await json(paymentFor(remoteExpiry.id), 200, { cookie: customer })).order.status, 'EXPIRED')
    const recovery = await make(customer, pickup, (await taxReview(customer, pickup)).reviewed)
    success(recovery.id)
    await stop()
    await prisma.$disconnect()
    await start()
    assert.equal((await json(paymentFor(recovery.id), 200, { cookie: customer })).order.paymentStatus, 'UNPAID')
    assert.ok(corePoolMetrics().total > 0, 'reconnected actual application pool is visible')
    const retrieve = stripe.checkout.sessions.retrieve, retrieveIntent = stripe.paymentIntents.retrieve
    let nestedCalls=0
    const terminateLock = async () => { const rows=await prisma.$queryRaw`SELECT pg_terminate_backend(pid) AS terminated FROM pg_locks WHERE locktype='advisory' AND classid=740923 AND objid=1 AND granted`;assert.ok(rows[0]?.terminated) }
    stripe.checkout.sessions.retrieve=async id=>{const result=await retrieve(id);if(id===sessionFor(recovery.id).id)await terminateLock();return result}
    stripe.paymentIntents.retrieve=async id=>{nestedCalls++;return retrieveIntent(id)}
    try { await assert.rejects(maintainPayments());assert.equal(nestedCalls,0);assert.equal((await json(paymentFor(recovery.id),200,{cookie:customer})).order.paymentStatus,'UNPAID') }
    finally {stripe.checkout.sessions.retrieve=retrieve;stripe.paymentIntents.retrieve=retrieveIntent}
    const postTax=stripe.tax.transactions.createFromCalculation;let acceptedCalls=0
    stripe.tax.transactions.createFromCalculation=async(params,options)=>{const result=await postTax(params,options);if(params.reference===recovery.id){acceptedCalls++;await terminateLock()}return result}
    try { await assert.rejects(maintainPayments());assert.equal(acceptedCalls,1);assert.ok((await prisma.payment.findUniqueOrThrow({where:{orderId:recovery.id}})).stripeTaxSaleId) }
    finally {stripe.tax.transactions.createFromCalculation=postTax}
    assert.equal((await maintainPayments()).failures, 0)
    assert.equal((await json(paymentFor(recovery.id), 200, { cookie: customer })).order.paymentStatus, 'PAID')
    assert.equal((await json('/orders', 200, { cookie: customer })).total, 3)
    assert.equal((await json('/cart', 200, { cookie: customer })).count, 0)
    const wholesale = await json('/admin/orders/' + recovery.id + '/refunds', 202, write(admin, {
      cents: 1075, reason: 'Fictional full refund', requestKey: randomUUID(),
    }))
    const full = refunds.get('re_' + wholesale.id)
    full.status = 'succeeded'
    await webhook('refund.updated', full)
    assert.equal(reversals.get(wholesale.id).params.mode, 'full')
    assert.equal((await json(paymentFor(recovery.id), 200, { cookie: customer })).order.paymentStatus, 'REFUNDED')
    assert.equal((await json(apiInventory, 200, { cookie: admin })).stock, 2)
    process.env.NODE_ENV = 'production'
    await expect('/admin/orders/' + recovery.id + '/test-payment', 404, write(admin))
    environment.STRIPE_SECRET_KEY = 'sk_live_fictional'
    assert.equal((await json('/checkout/options', 200)).stripe, undefined)
    environment.STRIPE_SECRET_KEY = 'sk_test_fictional'
    await prisma.cart.update({ where: { id: record.checkoutCartId }, data: { expiresAt: new Date(Date.now() - 10 * 86400_000) } })
    assert.equal(await cleanupExpiredGuestCarts(), 1)
    await expect(paymentFor(retry.id), 200, { headers: { 'X-Order-Access': retry.guestToken } })
  } finally {
    process.env.NODE_ENV = 'test'
    await stop()
    try {
      if (product) {
        const ids = (await prisma.order.findMany({ where: { items: { some: { productId: product.id } } }, select: { id: true } })).map(({ id }) => id)
        const payments = { payment: { orderId: { in: ids } } }
        await prisma.paymentEvent.deleteMany({ where: payments })
        await prisma.refund.deleteMany({ where: payments })
        await prisma.payment.deleteMany({ where: { orderId: { in: ids } } })
        for (const table of ['orderStatusHistory', 'inventoryReservation', 'orderAddress', 'orderItem']) await prisma[table].deleteMany({ where: { orderId: { in: ids } } })
        await prisma.order.deleteMany({ where: { id: { in: ids } } })
        await prisma.cartItem.deleteMany({ where: { productId: product.id } })
        await prisma.inventoryMovement.deleteMany({ where: { productId: product.id } })
        await prisma.product.delete({ where: { id: product.id } })
      }
      if (category) await prisma.productCategory.delete({ where: { id: category.id } })
      await prisma.cart.deleteMany({ where: { OR: [{ user: { email: { in: [patientEmail, otherEmail] } } }, { id: { in: guestCartIds } }] } })
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: { in: [patientEmail, otherEmail] } } } })
      await prisma.user.deleteMany({ where: { email: { in: [adminEmail, patientEmail, otherEmail] } } })
      if (previousSettings) {
        const { Prisma } = await import('../dist/generated/prisma/client.js')
        await prisma.shippingSettings.updateMany({ data: { ...previousSettings, pickupAddress: previousSettings.pickupAddress ?? Prisma.DbNull } })
      }
    } finally {
      await prisma.$disconnect()
    }
  }
})
