import { useRef } from 'react'
import { useCart, useCartChange } from '../hooks/useCart'
import { authErrorMessage } from '../services/api/auth'

export function AddToCart({ id, inStock, name }: { id: string; inStock: boolean; name: string }) {
  const cart = useCart()
  const add = useCartChange()
  const submitting = useRef(false)

  return <div>
    <button type="button" aria-label={`Add ${name} to cart`} disabled={!inStock || !cart.isSuccess || cart.authFailed || add.cartBusy}
      onClick={async () => {
        if (submitting.current || add.cartBusy) return
        submitting.current = true
        try { await add.mutateAsync({ kind: 'add', productId: id, quantity: 1 }) }
        catch { /* The mutation supplies feedback below. */ }
        finally { submitting.current = false }
      }}>{!inStock ? 'Out of stock' : add.isPending ? 'Adding…' : 'Add to Cart'}</button>
    {inStock && (cart.isError || cart.authFailed) && <p role="alert">Cart is unavailable. <button type="button" onClick={() => {
      if (cart.authFailed) window.location.reload()
      else void cart.refetch()
    }}>Try again</button></p>}
    {add.isSuccess && <p role="status">Added to your cart.</p>}
    {add.isError && <p role="alert">{authErrorMessage(add.error, 'Could not add this product.')}</p>}
  </div>
}
