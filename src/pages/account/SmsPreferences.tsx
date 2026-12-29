import { useMessagingPreview } from '../../context/ReleaseContext'
import { useId, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { getSmsPreference, saveSmsPreference, smsCategories, startSmsVerification, verifySms, type SmsPreference } from '../../services/api/sms'
import { CalendarDays, CheckCircle2, Info, MessageCircle, Package, ShieldCheck, Smartphone } from 'lucide-react'
import { AdminFeedback, UpdateFeedback } from '../admin/AdminUi'
import styles from './SmsPreferences.module.scss'

const categoryDetails = {
  APPOINTMENTS: { label: 'Appointments', description: 'Appointment confirmations, changes and reminders.', icon: CalendarDays },
  ACCOUNT: { label: 'Account Updates', description: 'New messages and updates in your patient portal.', icon: MessageCircle },
  ORDERS: { label: 'Orders', description: 'Order confirmations and shipping updates.', icon: Package },
}

const comparablePhone = (value: string) => value.trim().replace(/[ .()-]/g, '')

function PreferenceForm({ userId, data }: { userId: string; data: SmsPreference }) {
  const formId = useId()
  const [phone, setPhone] = useState(data.phone)
  const [language, setLanguage] = useState(data.language)
  const preview = useMessagingPreview()
  const [categories, setCategories] = useState(data.categories)
  const [consent, setConsent] = useState(false)
  const [requested, setRequested] = useState(false)
  const [code, setCode] = useState('')
  const [lastAction, setLastAction] = useState('')
  const client = useQueryClient()
  const unchangedNumber = data.phone === comparablePhone(phone)
  const verified = unchangedNumber && data.verified
  const consentOnFile = unchangedNumber && data.optedIn
  const canVerify = unchangedNumber && !!data.phone && !verified && !data.optedOutByCarrier && data.provider !== 'disabled'
  const canConsent = verified && !data.optedOutByCarrier && data.provider !== 'disabled'
  const optIn = unchangedNumber && (consentOnFile || (canConsent && consent))
  const mutation = useMutation({
    mutationFn: async (action: 'save' | 'withdraw' | 'start' | 'check') => {
      if (action === 'start') return startSmsVerification(userId)
      if (action === 'check') return verifySms(userId, code)
      if (action === 'withdraw') return saveSmsPreference(userId, { phone: data.phone, language: data.language, categories: data.categories, optIn: false })
      return saveSmsPreference(userId, { phone, language, categories, optIn })
    },
    onSuccess: (updated, action) => {
      if (updated) {
        client.setQueryData(['sms', userId, 'preferences'], updated)
        setPhone(updated.phone)
        setConsent(false)
      }
      if (action === 'start') setRequested(true)
      if (action === 'check' || !unchangedNumber) { setRequested(false); setCode('') }
      setLastAction(action === 'start' ? 'Verification requested.' : action === 'check' ? 'Phone verified.'
        : action === 'withdraw' ? 'SMS consent withdrawn.' : 'Preferences saved.')
    },
  })
  function save(event: FormEvent) {
    event.preventDefault()
    setLastAction('')
    mutation.mutate('save')
  }

  return <>
    {data.provider === 'disabled' && <p className={styles.banner}><Info size={18} aria-hidden="true" />
      <span>SMS delivery is currently unavailable. You can still withdraw your consent.</span>
    </p>}
    {data.provider === 'mock' && <p className={styles.banner}><Info size={18} aria-hidden="true" /><span>Test mode. Use a fictional phone number.</span></p>}
    {data.optedOutByCarrier && <p className={styles.banner}><Info size={18} aria-hidden="true" />
      <span>Carrier opt-out is active. Follow the carrier’s re-enrollment instructions before opting in here again.</span>
    </p>}

    <form id={formId} onSubmit={save} />
    <div className={styles.cards}>
      <section className={styles.card} aria-labelledby={formId + '-phone'}>
        <div className={styles.cardHeading}>
          <span className={styles.icon}><Smartphone size={22} aria-hidden="true" /></span>
          <h2 id={formId + '-phone'}>Phone Number</h2>
          <span className={styles.badge} data-verified={verified}>
            {verified && <CheckCircle2 size={15} aria-hidden="true" />}{verified ? 'Verified' : 'Not Verified'}
          </span>
        </div>
        <div className={styles.phoneControls}>
          <label>SMS phone number
            <input type="tel" autoComplete="tel" maxLength={32} placeholder="+1 212 555 0100" required
              form={formId} aria-describedby={formId + '-format'} disabled={mutation.isPending} value={phone}
              onChange={(event) => {
                const next = event.target.value
                setPhone(next)
                if (comparablePhone(next) !== comparablePhone(phone)) {
                  setConsent(false)
                  setRequested(false)
                  setCode('')
                }
              }} />
            <small id={formId + '-format'}>Include + and your country code, for example +1 212 555 0100.</small>
          </label>
          <label>Preferred language
            <select form={formId} value={language} disabled={mutation.isPending} onChange={(event) => setLanguage(event.target.value === 'ru' ? 'ru' : 'en')}>
              <option value="en">English</option><option value="ru">Русский</option>
            </select>
          </label>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={!canVerify || mutation.isPending}
            onClick={() => mutation.mutate('start')}>
            {requested ? 'Request another code' : 'Verify Number'}
          </button>
          {!verified && data.provider !== 'disabled' && !data.optedOutByCarrier && (!unchangedNumber || !data.phone)
            && <small>Save your number before requesting a verification code.</small>}
        </div>
        {canVerify && requested && <form className={styles.codeForm} onSubmit={(event) => { event.preventDefault(); mutation.mutate('check') }}>
          <label>Verification code
            <input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
              required disabled={mutation.isPending} value={code} onChange={(event) => setCode(event.target.value)} />
          </label>
          <button className={styles.secondary} type="submit" disabled={mutation.isPending}>Verify code</button>
        </form>}
      </section>

      <section className={styles.card} aria-labelledby={formId + '-categories'}>
        <h2 id={formId + '-categories'}>Notification Preferences</h2>
        <div className={styles.categories}>
          {smsCategories.filter(value => !preview || value !== 'ORDERS').map((category) => {
            const { label, description, icon: Icon } = categoryDetails[category]
            const id = formId + '-' + category
            return <label className={styles.category} key={category}>
              <span className={styles.icon}><Icon size={19} aria-hidden="true" /></span>
              <span className={styles.categoryCopy}><strong id={id}>{label}</strong><small id={id + '-help'}>{description}</small></span>
              <span className={styles.switch}>
                <input form={formId} type="checkbox" role="switch" aria-labelledby={id} aria-describedby={id + '-help'}
                  checked={categories.includes(category)} disabled={mutation.isPending} onChange={(event) =>
                    setCategories(event.target.checked ? [...categories, category] : categories.filter((value) => value !== category))} />
                <span aria-hidden="true" />
              </span>
            </label>
          })}
        </div>
      </section>

      <section className={styles.card} aria-labelledby={formId + '-consent'}>
        <div className={styles.cardHeading}>
          <span className={styles.icon}><ShieldCheck size={22} aria-hidden="true" /></span>
          <h2 id={formId + '-consent'}>Consent &amp; Privacy</h2>
        </div>
        {consentOnFile && <p className={styles.consentStatus}><CheckCircle2 size={18} aria-hidden="true" />SMS consent on file</p>}
        <div className={styles.consent}>
          {!consentOnFile && <input id={formId + '-opt-in'} form={formId} type="checkbox" checked={consent} disabled={!canConsent || mutation.isPending}
            onChange={(event) => setConsent(event.target.checked)} />}
          <label htmlFor={consentOnFile ? undefined : formId + '-opt-in'}>I agree to receive recurring automated transactional text messages from Viva Derma at this number for the updates I select. Message frequency varies. Message and data rates may apply. Reply <strong>STOP</strong> to opt out or <strong>HELP</strong> for help.</label>
        </div>
        <p>Consent is optional and is not required to create an account, book an appointment or make a purchase. Mobile opt-in data and consent will not be shared with third parties for their marketing or promotional purposes.</p>
        <p><a href="https://vivadermaclinic.com/privacy-policy">Privacy Policy</a> · <a href="https://vivadermaclinic.com/terms-and-conditions">Terms and Conditions</a></p>
        {data.optedIn && <button type="button" className={styles.secondary} disabled={mutation.isPending}
          onClick={() => mutation.mutate('withdraw')}>Withdraw SMS consent</button>}
      </section>
    </div>

    <div className={styles.footer}>
      <button className={styles.primary} type="submit" form={formId}
        disabled={mutation.isPending || (optIn && !categories.length)}>Save Preferences</button>
      {optIn && !categories.length && <small>Select at least one category to save with SMS consent.</small>}
      <UpdateFeedback pending={mutation.isPending} error={mutation.error} success={false} />
      {mutation.isSuccess && lastAction && <p className={styles.success} role="status"><CheckCircle2 size={17} aria-hidden="true" />{lastAction}</p>}
    </div>
  </>
}

export function SmsPreferences() {
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const query = useQuery({ queryKey: ['sms', userId, 'preferences'], enabled: !!userId,
    queryFn: ({ signal }) => getSmsPreference(userId, signal) })
  return <div className={styles.page}>
    <header className={styles.intro}>
      <h1>SMS Preferences</h1>
      <p>Manage text notifications. In-app notifications remain available.</p>
    </header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data && <PreferenceForm key={userId} data={query.data} userId={userId} />}
  </div>
}
