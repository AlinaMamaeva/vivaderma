export const clinicContact = {
  phone: '+19296272128',
  phoneLabel: '+1 (929) 627-2128',
  email: 'anguraberdibekova@gmail.com',
  instagramUrl: 'https://www.instagram.com/angura.berdibekova/',
  instagramHandle: '@angura.berdibekova',
}

function publicHttpsUrl(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
}

export const clinicFooterDetails = {
  address: import.meta.env.VITE_CLINIC_ADDRESS?.trim(),
  facebookUrl: publicHttpsUrl(import.meta.env.VITE_CLINIC_FACEBOOK_URL),
  privacyPolicyUrl: import.meta.env.STATIC_INFORMATIONAL ? '/privacy-policy' : publicHttpsUrl(import.meta.env.VITE_PRIVACY_POLICY_URL),
  termsUrl: import.meta.env.STATIC_INFORMATIONAL ? '/terms-and-conditions' : publicHttpsUrl(import.meta.env.VITE_TERMS_URL),
  shippingReturnsUrl: publicHttpsUrl(import.meta.env.VITE_SHIPPING_RETURNS_URL),
  refundReturnUrl: publicHttpsUrl(import.meta.env.VITE_REFUND_RETURN_POLICY_URL),
  shippingUrl: publicHttpsUrl(import.meta.env.VITE_SHIPPING_POLICY_URL),
  appointmentCancellationUrl: publicHttpsUrl(import.meta.env.VITE_APPOINTMENT_CANCELLATION_POLICY_URL),
}
