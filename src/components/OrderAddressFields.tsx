import { usStates, type Address } from '../services/api/orders'

export function OrderAddressFields({ initial }: { initial?: Address | null }) {
  return <>
    <label>Street address<input name="street" autoComplete="address-line1" required maxLength={120} defaultValue={initial?.street} /></label>
    <label>Apartment or suite<input name="apartment" autoComplete="address-line2" maxLength={60} defaultValue={initial?.apartment} /></label>
    <label>City<input name="city" autoComplete="address-level2" required maxLength={80} defaultValue={initial?.city} /></label>
    <label>State<select name="state" autoComplete="address-level1" required defaultValue={initial?.state ?? ''}>
      <option value="">Choose a state</option>{usStates.map((state) => <option key={state}>{state}</option>)}
    </select></label>
    <label>ZIP code<input name="zip" autoComplete="postal-code" inputMode="numeric" required pattern="[0-9]{5}(-[0-9]{4})?" maxLength={10} defaultValue={initial?.zip} /></label>
  </>
}

export function addressFromForm(form: FormData): Address {
  return {
    street: String(form.get('street') ?? ''), apartment: String(form.get('apartment') ?? ''),
    city: String(form.get('city') ?? ''), state: String(form.get('state') ?? ''), zip: String(form.get('zip') ?? ''),
  }
}

export function OrderAddress({ address }: { address: Address }) {
  return <address>{address.street}{address.apartment && `, ${address.apartment}`}<br />{address.city}, {address.state} {address.zip}</address>
}
