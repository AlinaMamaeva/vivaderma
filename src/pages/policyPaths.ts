export const policyLinks = [
  { to: '/privacy-policy', label: 'Privacy Policy' },
  { to: '/terms-and-conditions', label: 'Terms and Conditions' },
  { to: '/refund-return-policy', label: 'Refund and Return Policy' },
  { to: '/shipping-policy', label: 'Shipping Policy' },
  { to: '/appointment-cancellation-policy', label: 'Appointment Cancellation Policy' },
] as const

export const policyPreviewEnabled = import.meta.env.DEV || import.meta.env.MODE === 'policy-preview'
