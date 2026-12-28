import { useEffect, useRef, useState } from 'react'
import { NavLink, useBlocker } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Store, Truck } from 'lucide-react'
import { OrderAddressFields, addressFromForm } from '../../components/OrderAddressFields'
import { checkoutKey, getShippingSettings, saveShippingSettings, usStates, type ShippingSettings as Settings } from '../../services/api/orders'
import { authErrorMessage } from '../../services/api/auth'
import { useModalDialog } from '../../hooks/useModalDialog'
import { AdminFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'
import ui from './ShippingSettings.module.scss'

const key = ['admin', 'shipping-settings']
const names: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky',
  LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

const usd = (value: number | null) => value == null ? '' : (value / 100).toFixed(2)
function cents(value: string) {
  const text = value.trim()
  if (!text) return null
  if (!/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(text)) return NaN
  const [whole, fraction = ''] = text.split('.')
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return amount <= 2147483647 ? amount : NaN
}

export function SettingsNavigation() {
  return <nav aria-label="Settings sections" className={ui.tabs}>
    <NavLink to="/admin/settings/schedule">Schedule</NavLink>
    <NavLink to="/admin/settings/shipping">Shipping &amp; Pickup</NavLink>
  </nav>
}

function ShippingEditor({ settings }: { settings: Settings }) {
  const client = useQueryClient()
  const [pickup, setPickup] = useState(settings.pickupEnabled)
  const [shipping, setShipping] = useState(settings.shippingEnabled)
  const [regions, setRegions] = useState(settings.regions)
  const [search, setSearch] = useState('')
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const blocker = useBlocker(dirty)
  const stay = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(blocker.state === 'blocked', stay)
  const filtered = usStates.filter(code => (names[code] + ' ' + code).toLowerCase().includes(search.trim().toLowerCase()))
  const update = useMutation({
    mutationFn: saveShippingSettings,
    onSuccess: async (_, saved) => {
      client.setQueryData(key, saved)
      await Promise.all([client.invalidateQueries({ queryKey: key }), client.invalidateQueries({ queryKey: checkoutKey })])
      setDirty(false)
    },
    onSettled: () => { saving.current = false },
  })
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function changed() {
    setDirty(true)
    setError('')
    update.reset()
  }

  return <form className={ui.editor} onChange={event => {
    if (!(event.target instanceof HTMLInputElement && event.target.type === 'search')) changed()
  }} onSubmit={event => {
    event.preventDefault()
    if (saving.current || !dirty) return
    const form = new FormData(event.currentTarget)
    const flatRateCents = cents(String(form.get('flat') ?? ''))
    const freeThresholdCents = cents(String(form.get('threshold') ?? ''))
    if (Number.isNaN(flatRateCents) || Number.isNaN(freeThresholdCents)) {
      setError('Enter a USD amount from $0 to $21,474,836.47 with up to two decimal places.')
      return
    }
    if (shipping && (flatRateCents === null || !regions.length)) {
      setError('Enter a flat rate and select at least one shipping destination.')
      return
    }
    saving.current = true
    update.mutate({
      shippingEnabled: shipping, pickupEnabled: pickup, flatRateCents, freeThresholdCents, regions,
      pickupAddress: pickup ? addressFromForm(form) : settings.pickupAddress,
      pickupInstructions: String(form.get('instructions') ?? ''),
    })
  }}>
    <fieldset disabled={update.isPending} className={ui.cards}>
      <section>
        <header><Truck size={23} /><h2>Shipping</h2>
          <input type="checkbox" role="switch" aria-label="Enable shipping" checked={shipping} onChange={event => setShipping(event.target.checked)} />
        </header>
        <div className={ui.fields}>
          <label>Flat rate (USD)<input name="flat" inputMode="decimal" required={shipping} defaultValue={usd(settings.flatRateCents)} placeholder="0.00" /></label>
          <label>Free shipping threshold (USD)<input name="threshold" inputMode="decimal" defaultValue={usd(settings.freeThresholdCents)} placeholder="Optional" /></label>
        </div>
        <p>Leave the threshold blank to apply the flat rate to every shipment.</p>
        <label>Shipping destinations<input type="search" placeholder="Search by state or abbreviation" value={search}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          onChange={event => setSearch(event.target.value)} /></label>
        <div className={ui.tools}>
          <span role="status">{regions.length} of {usStates.length} selected</span>
          <button type="button" onClick={() => { setRegions(usStates); changed() }}>Select All</button>
          <button type="button" onClick={() => { setRegions([]); changed() }}>Clear All</button>
        </div>
        <div className={ui.states} role="group" aria-label="Supported states and DC">
          {filtered.map(code => <label key={code}><input type="checkbox" checked={regions.includes(code)}
            onChange={event => setRegions(event.target.checked ? [...regions, code] : regions.filter(item => item !== code))} />{names[code]}</label>)}
          {!filtered.length && <p>No matching states.</p>}
        </div>
      </section>
      <section>
        <header><Store size={23} /><h2>Local Pickup</h2>
          <input type="checkbox" role="switch" aria-label="Enable local pickup" checked={pickup} onChange={event => setPickup(event.target.checked)} />
        </header>
        <p>{pickup ? 'Enter the private pickup address for tax calculation. Customers will not see this address.' : 'Pickup is off. Your saved address will be kept.'}</p>
        <fieldset className={ui.fields} disabled={!pickup} hidden={!pickup}>
          <OrderAddressFields initial={settings.pickupAddress} />
        </fieldset>
        <label>Private pickup notes<textarea name="instructions" rows={4} maxLength={500} defaultValue={settings.pickupInstructions}
          placeholder="Internal notes only. Contact customers directly to arrange pickup." /></label>
      </section>
    </fieldset>
    <footer>
      {error || update.isError ? <span role="alert">{error || authErrorMessage(update.error, 'Could not save settings. Try again.')}</span>
        : <span role="status">{update.isPending ? 'Saving…' : dirty ? 'Unsaved changes' : update.isSuccess ? 'Delivery settings saved.' : ''}</span>}
      <button className={ui.primary} type="submit" disabled={!dirty || update.isPending}>Save Delivery Settings</button>
    </footer>
    {blocker.state === 'blocked' && <dialog ref={dialog} onCancel={() => blocker.reset()} aria-labelledby="leave-heading">
      <h2 id="leave-heading">{update.isPending ? 'Saving settings…' : dirty ? 'Discard unsaved changes?' : 'Settings saved'}</h2>
      <button type="button" ref={stay} onClick={() => blocker.reset()}>Stay here</button>
      <button type="button" className={ui.primary} disabled={update.isPending} onClick={() => blocker.proceed()}>{dirty ? 'Discard and leave' : 'Leave'}</button>
    </dialog>}
  </form>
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
