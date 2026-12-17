import { useState } from 'react'
import { NavLink } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OrderAddressFields, addressFromForm } from '../../components/OrderAddressFields'
import { checkoutKey, getShippingSettings, saveShippingSettings, usStates, type ShippingSettings as Settings } from '../../services/api/orders'
import { AdminFeedback, UpdateFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'
import editor from './ClinicManagement.module.scss'

const key = ['admin', 'shipping-settings']

export function SettingsNavigation() {
  return <nav aria-label="Settings sections" className={styles.actions}>
    <NavLink to="/admin/settings/schedule">Schedule</NavLink>
    <NavLink to="/admin/settings/shipping">Shipping and pickup</NavLink>
  </nav>
}

function ShippingEditor({ settings }: { settings: Settings }) {
  const client = useQueryClient()
  const [pickup, setPickup] = useState(settings.pickupEnabled)
  const [shipping, setShipping] = useState(settings.shippingEnabled)
  const update = useMutation({ mutationFn: saveShippingSettings, onSuccess: async () => {
    await Promise.all([client.invalidateQueries({ queryKey: key }), client.invalidateQueries({ queryKey: checkoutKey })])
  } })
  return <section className={styles.card}>
    <h2>Shipping and pickup</h2>
    <form className={editor.form} onSubmit={(event) => {
      event.preventDefault()
      if (update.isPending) return
      const form = new FormData(event.currentTarget)
      const amount = (name: string) => String(form.get(name) ?? '') === '' ? null : Number(form.get(name))
      update.mutate({
        shippingEnabled: shipping, pickupEnabled: pickup, flatRateCents: amount('flat'),
        freeThresholdCents: amount('threshold'), regions: form.getAll('regions').map(String),
        pickupAddress: pickup ? addressFromForm(form) : settings.pickupAddress,
        pickupInstructions: String(form.get('instructions') ?? ''),
      })
    }}>
      <fieldset className={editor.fields} disabled={update.isPending}>
        <label className={editor.check}><input type="checkbox" checked={shipping} onChange={(event) => setShipping(event.target.checked)} /> Enable shipping</label>
        <label>Flat rate in USD cents<input name="flat" type="number" min={0} max={2147483647} required={shipping} defaultValue={settings.flatRateCents ?? ''} /></label>
        <label>Free shipping threshold in USD cents<input name="threshold" type="number" min={0} max={2147483647} defaultValue={settings.freeThresholdCents ?? ''} /></label>
        <label>Supported states and DC<select multiple size={6} name="regions" required={shipping} defaultValue={settings.regions}>
          {usStates.map((state) => <option key={state}>{state}</option>)}
        </select></label>
        <label className={editor.check}><input type="checkbox" checked={pickup} onChange={(event) => setPickup(event.target.checked)} /> Enable local pickup</label>
        {pickup && <OrderAddressFields initial={settings.pickupAddress} />}
        <label className={editor.full}>Pickup instructions<textarea name="instructions" rows={3} maxLength={500} defaultValue={settings.pickupInstructions} /></label>
      </fieldset>
      <div><button type="submit" disabled={update.isPending}>Save delivery settings</button></div>
      <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
    </form>
  </section>
}

export function ShippingSettingsPage() {
  const settings = useQuery({ queryKey: key, queryFn: ({ signal }) => getShippingSettings(signal) })
  return <>
    <h1 className={styles.heading}>Settings</h1>
    <div className={styles.card}><SettingsNavigation /></div>
    <AdminFeedback loading={settings.isPending} error={settings.error} retry={() => void settings.refetch()} />
    {settings.data && <ShippingEditor settings={settings.data} />}
  </>
}
