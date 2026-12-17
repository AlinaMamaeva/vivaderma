import { useRef, useState } from 'react'
import { useCart, useCartChange } from '../hooks/useCart'
import { Minus, Plus } from 'lucide-react'
import { dollars } from '../services/api/shop'
import { authErrorMessage } from '../services/api/auth'

const maxQuantity = 99

export function AddToCart({ id, inStock, name, purchase }: {
  id: string; inStock: boolean; name: string
  purchase?: { priceCents: number; quantityClass: string }
}) {
  const cart = useCart()
  const add = useCartChange()
  const submitting = useRef(false)
  const [selectedQuantity, setSelectedQuantity] = useState(1)
  const quantity = purchase ? selectedQuantity : 1
  const subtotal = purchase && dollars.format(purchase.priceCents * quantity / 100)

  return <div>
    {purchase && inStock && <div className={purchase.quantityClass}>
      <span>Quantity</span>
      <div role="group" aria-label="Item quantity">
        <button type="button" aria-label="Decrease quantity" disabled={add.cartBusy || quantity <= 1}
          onClick={() => setSelectedQuantity((value) => Math.max(1, value - 1))}><Minus size={16} aria-hidden="true" /></button>
        <output aria-label="Quantity" aria-live="polite">{quantity}</output>
        <button type="button" aria-label="Increase quantity" disabled={add.cartBusy || quantity >= maxQuantity}
          onClick={() => setSelectedQuantity((value) => Math.min(maxQuantity, value + 1))}><Plus size={16} aria-hidden="true" /></button>
      </div>
    </div>}
    <button type="button" aria-label={purchase
      ? !inStock ? 'Out of stock' : add.isPending ? 'Adding to cart' : `Add to Cart, ${name}, ${quantity} ${quantity === 1 ? 'item' : 'items'}, ${subtotal}`
      : `Add ${name} to cart`} disabled={!inStock || !cart.isSuccess || cart.authFailed || add.cartBusy}
      onClick={async () => {
        if (submitting.current || add.cartBusy) return
        submitting.current = true
        try { await add.mutateAsync({ kind: 'add', productId: id, quantity }) }
        catch { /* The mutation supplies feedback below. */ }
        finally { submitting.current = false }
      }}>{!inStock ? 'Out of stock' : add.isPending ? 'Adding…' : <>Add to Cart{subtotal && <span>{subtotal}</span>}</>}</button>
    {inStock && (cart.isError || cart.authFailed) && <p role="alert">Cart is unavailable. <button type="button" onClick={() => {
      if (cart.authFailed) window.location.reload()
      else void cart.refetch()
    }}>Try again</button></p>}
    {add.isSuccess && <p role="status">{purchase && add.variables.kind === 'add' && add.variables.quantity > 1
      ? `Added ${add.variables.quantity} items to your cart.` : 'Added to your cart.'}</p>}
    {add.isError && <p role="alert">{authErrorMessage(add.error, 'Could not add this product.')}</p>}
  </div>
}
