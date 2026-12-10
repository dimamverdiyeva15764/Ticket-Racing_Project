import type { PaymentMethodId } from '../api/types'

export interface PaymentMethodInfo {
  id: PaymentMethodId
  brand: 'visa' | 'mastercard' | 'generic'
  label: string
  last4: string
  note: string
}

/** Exactly the three simulated methods the backend accepts (test mode only). */
export const PAYMENT_METHODS: readonly PaymentMethodInfo[] = [
  {
    id: 'pm_card_visa',
    brand: 'visa',
    label: 'Test Visa',
    last4: '4242',
    note: 'Always approves',
  },
  {
    id: 'pm_card_mastercard',
    brand: 'mastercard',
    label: 'Test Mastercard',
    last4: '4444',
    note: 'Always approves',
  },
  {
    id: 'pm_card_declined',
    brand: 'generic',
    label: 'Test card',
    last4: '0002',
    note: 'Always declined — to try failure handling',
  },
]

export function paymentMethodLabel(id: string | null): string {
  if (!id) return '—'
  const method = PAYMENT_METHODS.find((m) => m.id === id)
  return method ? `${method.label} •••• ${method.last4}` : id
}
