import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '../services/api/client'
import { clearGuestOrderCodes, pruneGuestOrderCodes } from '../services/guestOrderAccess'

const HostedAI = createContext({ text: false, voice: false })
export function useHostedAI() { return useContext(HostedAI) }
const ClaudeContext = createContext(false)
export function useClaudeScribe() { return useContext(ClaudeContext) }
const AssistantContext = createContext(false)
export function useAssistantPreview() { return useContext(AssistantContext) }
const PaymentContext = createContext(false)
export function usePaymentPreview() { return useContext(PaymentContext) }
const StoreAdminContext = createContext(false)
export function useStoreAdmin() { return useContext(StoreAdminContext) }
const ShopContext = createContext(false)
export function useShopPreview() { return useContext(ShopContext) }
const HostedCare = createContext(false)
export function useHostedCare() { return useContext(HostedCare) }
const MessagingContext = createContext(false)
export function useMessagingPreview() { return useContext(MessagingContext) }

const PhotoContext = createContext(false)
export function usePhotoPreview() { return useContext(PhotoContext) }

const ClinicalContext = createContext(false)
export function useClinicalPreview() { return useContext(ClinicalContext) }

const BookingContext = createContext(false)
export function useBookingPreview() { return useContext(BookingContext) }

const StaffContext = createContext(false)
export function useStaffPortal() { return useContext(StaffContext) }

const ReleaseContext = createContext(false)

export function usePublicRelease() {
  return useContext(ReleaseContext)
}

export function ReleaseGate({ children }: { children: (publicOnly: boolean) => ReactNode }) {
  const mode = useQuery({
    queryKey: ['site-mode'],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<{ publicOnly: boolean; hostedAI?: { text: boolean; voice: boolean }; storeAdmin?: boolean; clientSkincare?: boolean; staffOnly?: boolean; bookingPreview?: boolean; clinicalPreview?: boolean; photoPreview?: boolean; messagingPreview?: boolean; shopPreview?: boolean; paymentPreview?: boolean; assistantPreview?: boolean; claudeScribe?: boolean }>('/site-mode', { signal })
      if (typeof data?.publicOnly !== 'boolean') throw new Error('Invalid site mode.')
      if (data.storeAdmin !== undefined && (data.storeAdmin !== true || data.bookingPreview !== true ||
          data.staffOnly || data.publicOnly || data.shopPreview || data.paymentPreview || data.assistantPreview ||
          data.claudeScribe || !!data.clinicalPreview !== !!data.clientSkincare)) throw new Error('Invalid store management mode.')
      if (data.assistantPreview !== undefined && (data.assistantPreview !== true || data.paymentPreview !== true)) throw new Error('Invalid site mode.')
      if (data.paymentPreview !== undefined && (data.paymentPreview !== true || data.shopPreview !== true)) throw new Error('Invalid site mode.')
      if (data.shopPreview !== undefined && (data.shopPreview !== true || data.messagingPreview !== true)) throw new Error('Invalid site mode.')
      if (data.messagingPreview !== undefined && (data.messagingPreview !== true || data.photoPreview !== true)) throw new Error('Invalid site mode.')
      if (data.photoPreview !== undefined && (data.photoPreview !== true || data.clinicalPreview !== true)) {
        throw new Error('Invalid site mode.')
      }
      if (data.clinicalPreview !== undefined) {
        if (data.clinicalPreview !== true || data.bookingPreview !== true || data.publicOnly || data.staffOnly) throw new Error('Invalid site mode.')
        if (data.clientSkincare) {
          if (!data.messagingPreview || data.shopPreview || data.claudeScribe) throw new Error('Invalid client portal.')
          return { care:true, store: data.storeAdmin === true, text: data.hostedAI?.text === true, voice: data.hostedAI?.voice === true }
        }
        return data.assistantPreview ? 'assistant' : data.paymentPreview ? 'payments' : data.shopPreview ? 'shop' : data.messagingPreview ? 'messaging' : data.photoPreview ? 'photos' : 'clinical'
      }
      if (data.bookingPreview !== undefined) {
        if (data.bookingPreview !== true || data.publicOnly || data.staffOnly) throw new Error('Invalid site mode.')
        if (data.hostedAI) return { care:false, store:data.storeAdmin === true, text:data.hostedAI.text === true, voice:data.hostedAI.voice === true }
        return data.storeAdmin ? 'booking-store' : 'booking'
      }
      return data.publicOnly ? 'public' : data.staffOnly === true ? 'staff' : data.claudeScribe === true ? 'claude' : 'full'
    },
    retry: false, staleTime: Infinity, refetchOnWindowFocus: false,
  })
  // An unavailable or invalid configuration cannot enable private features.
  const publicOnly = !mode.isSuccess || mode.data === 'public'
  useEffect(() => {
    if (mode.isSuccess && mode.data === 'public') clearGuestOrderCodes()
    else if (!mode.isPending) pruneGuestOrderCodes()
  }, [mode.isPending, mode.isSuccess, mode.data])
  useEffect(() => {
    // AuthProvider is absent while mode verification is unavailable. Still
    // honor explicit cross-tab session invalidation during that interval.
    if (!publicOnly || typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('vivaderma-session')
    channel.onmessage = ({ data }) => { if (data === 'changed') clearGuestOrderCodes() }
    return () => channel.close()
  }, [publicOnly])
  if (mode.isPending) return <main role="status">Loading website…</main>
  const features = typeof mode.data === 'object' ? mode.data : undefined
  const care = features?.care === true
  const storeAdmin = mode.data === 'booking-store' || features?.store === true
  const assistant = mode.data === 'assistant'
  const payments = assistant || mode.data === 'payments'
  const shop = payments || mode.data === 'shop'
  const messaging = care || shop || mode.data === 'messaging'
  const photos = messaging || mode.data === 'photos'
  const clinical = photos || mode.data === 'clinical'
  return <HostedAI.Provider value={features ?? { text: false, voice: false }}><StoreAdminContext.Provider value={storeAdmin}><HostedCare.Provider value={care}><ClaudeContext.Provider value={mode.data === 'claude'}><AssistantContext.Provider value={assistant}><PaymentContext.Provider value={payments}><ShopContext.Provider value={shop}><MessagingContext.Provider value={messaging}><PhotoContext.Provider value={photos}>
    <ClinicalContext.Provider value={clinical}>
    <BookingContext.Provider value={mode.data === 'booking' || !!features || storeAdmin || clinical}>
    <StaffContext.Provider value={mode.data === 'staff'}><ReleaseContext.Provider value={publicOnly}>{children(publicOnly)}</ReleaseContext.Provider></StaffContext.Provider>
  </BookingContext.Provider></ClinicalContext.Provider></PhotoContext.Provider></MessagingContext.Provider></ShopContext.Provider></PaymentContext.Provider></AssistantContext.Provider></ClaudeContext.Provider></HostedCare.Provider></StoreAdminContext.Provider></HostedAI.Provider>
}
