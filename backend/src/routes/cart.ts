import { rateLimit, ipIdentity, cartIdentity } from '../middleware/rate-limit.js'
import { Router, json, type Request, type RequestHandler } from 'express'
import { getSessionToken, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { guestCartToken, issueGuestCartToken } from '../middleware/guest-cart-cookie.js'
import { sessionFromToken } from '../services/auth.js'
import { changeCart, needsNewGuestToken, readCart, type CartOwner } from '../services/cart.js'
import { cartAdd, cartUpdate } from '../schemas/cart.js'
import { shopId } from '../schemas/shop.js'

export const cartRouter = Router()
const parseJson = json({ limit: '2kb' })

cartRouter.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next()
  requireTrustedOrigin(req, res, (error?: unknown) => {
    if (error) return next(error)
    next()
  })
})

export const resolveCartOwner: RequestHandler = async (req, res, next) => {
  const session = await sessionFromToken(getSessionToken(req.headers.cookie))
  // This header is a precondition only. Ownership always comes from the cookies.
  const expected = req.get('X-Cart-Identity')
  if (expected && expected !== (session?.user.id ?? 'guest')) {
    throw new HttpError(409, 'CART_IDENTITY_CHANGED', 'The active account changed. Refresh your cart and try again.')
  }
  if (session) res.locals.owner = { userId: session.user.id } satisfies CartOwner
  else {
    const token = guestCartToken(req)
    res.locals.owner = { guestToken: token && !(await needsNewGuestToken(token)) ? token : issueGuestCartToken(res) } satisfies CartOwner
  }
  next()
}

cartRouter.use(rateLimit('cartIp', ipIdentity), resolveCartOwner)
cartRouter.use((req, res, next) => rateLimit(req.method === 'GET' || req.method === 'HEAD' ? 'cartRead' : 'cartWrite', cartIdentity)(req, res, next))
cartRouter.get('/', async (_req, res) => { res.json(await readCart(res.locals.owner)) })
cartRouter.post('/items', parseJson, async (req, res) => {
  res.json(await changeCart(res.locals.owner, { kind: 'add', ...cartAdd.parse(req.body) }))
})
cartRouter.put('/items/:id', parseJson, async (req, res) => {
  res.json(await changeCart(res.locals.owner, { kind: 'update', productId: productId(req), ...cartUpdate.parse(req.body) }))
})
cartRouter.delete('/items/:id', parseJson, async (req, res) => {
  res.json(await changeCart(res.locals.owner, { kind: 'remove', productId: productId(req) }))
})
cartRouter.delete('/', parseJson, async (_req, res) => {
  res.json(await changeCart(res.locals.owner, { kind: 'clear' }))
})

function productId(req: Request) {
  return shopId.parse(req.params.id)
}
