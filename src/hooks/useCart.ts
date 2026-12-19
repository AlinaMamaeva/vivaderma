import { isAxiosError } from 'axios'
import { isRateLimitError } from '../services/api/client'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import { cartKey, changeCart, fetchCart } from '../services/api/cart'
import type { ApiErrorResponse, AuthUser } from '../types/api'

function identityChanged(error: unknown) {
  return isAxiosError<ApiErrorResponse>(error) && error.response?.data?.error?.code === 'CART_IDENTITY_CHANGED'
}

export function useCart() {
  const { user, loading, failed } = useAuth()
  const client = useQueryClient()
  const query = useQuery({
    queryKey: [...cartKey, user?.id ?? null],
    queryFn: async ({ signal }) => {
      try {
        return await fetchCart(signal, user?.id)
      } catch (error) {
        if (identityChanged(error)) void client.invalidateQueries({ queryKey: ['auth', 'me'] })
        throw error
      }
    },
    retry: (attempt, error) => !identityChanged(error) && !isRateLimitError(error) && attempt < 2,
    enabled: !loading && !failed,
    staleTime: 10_000,
    refetchInterval: 30_000,
  })
  return { ...query, authFailed: failed }
}

export function useCartChange() {
  const { user } = useAuth()
  const key = [...cartKey, user?.id ?? null]
  const client = useQueryClient()
  const pending = useIsMutating({ mutationKey: cartKey }) > 0
  const mutation = useMutation({
    mutationKey: cartKey,
    scope: { id: 'shopping-cart' },
    mutationFn: async (change: Parameters<typeof changeCart>[0]) => {
      // Queued work must never execute with a different account's credentials.
      if ((client.getQueryData<AuthUser | null>(['auth', 'me'])?.id ?? null) !== (user?.id ?? null)) {
        throw new Error('The active account changed.')
      }
      return changeCart(change, user?.id)
    },
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (cart) => {
      if ((client.getQueryData<AuthUser | null>(['auth', 'me'])?.id ?? null) === (user?.id ?? null)) client.setQueryData(key, cart)
    },
    onError: (error) => {
      if (identityChanged(error)) void client.invalidateQueries({ queryKey: ['auth', 'me'] })
      else void client.invalidateQueries({ queryKey: key })
    },
  })
  return { ...mutation, cartBusy: pending }
}
