import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { clinicContact, clinicFooterDetails } from '../clinicContact'
import { usePublicRelease } from '../context/ReleaseContext'
import { policyLinks, policyPreviewEnabled } from '../pages/policyPaths'
import { clinicHoursKey, getClinicHours, type ClinicHours } from '../services/api/clinicHours'
import styles from './Footer.module.scss'

const explore = [
  { to: '/about-angura', label: 'About Angura' },
  { to: '/treatments', label: 'Treatments' },
  { to: '/acne-program', label: 'Acne Program' },
  { to: '/shop', label: 'Shop' },
]

const account = [
  { to: '/account', label: 'Patient Portal' },
  { to: '/account/orders', label: 'My Orders' },
  { to: '/book-appointment', label: 'Book an Appointment' },
]

const social = [
  { href: clinicContact.instagramUrl, label: 'Instagram' },
  { href: clinicFooterDetails.facebookUrl, label: 'Facebook' },
  { href: clinicContact.email ? 'mailto:' + clinicContact.email : undefined, label: 'Email' },
].filter(({ href }) => href)

const policies = [
  { href: clinicFooterDetails.privacyPolicyUrl, label: 'Privacy Policy' },
  { href: clinicFooterDetails.termsUrl, label: 'Terms & Conditions' },
  { href: clinicFooterDetails.refundReturnUrl, label: 'Refund and Return Policy' },
  { href: clinicFooterDetails.shippingUrl, label: 'Shipping Policy' },
  { href: !clinicFooterDetails.refundReturnUrl || !clinicFooterDetails.shippingUrl ? clinicFooterDetails.shippingReturnsUrl : undefined, label: 'Shipping & Returns' },
  { href: clinicFooterDetails.appointmentCancellationUrl, label: 'Appointment Cancellation Policy' },
].filter(({ href }) => href)

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', timeZone: 'UTC' })

function displayTime(value: string) {
  const [hours, minutes] = value.split(':').map(Number)
  return clock.format(new Date(Date.UTC(2000, 0, 1, hours, minutes)))
}

function OpeningHours({ hours }: { hours: ClinicHours }) {
  const days = hours.weekly.map((intervals, day) => ({
    day, label: intervals.map(({ start, end }) => displayTime(start) + '–' + displayTime(end)).join(', '),
  }))
  const grouped = days.reduce<{ first: number; last: number; label: string }[]>((groups, entry) => {
    const previous = groups.at(-1)
    if (previous?.label === entry.label) previous.last = entry.day
    else groups.push({ first: entry.day, last: entry.day, label: entry.label })
    return groups
  }, [])
  const timeZone = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timeZone, timeZoneName: 'shortGeneric',
  }).formatToParts().find(({ type }) => type === 'timeZoneName')?.value

  return <div className={styles.hours}>
    <h3>Regular hours{timeZone && <span> ({timeZone})</span>}</h3>
    <dl>
      {grouped.map(({ first, last, label }) => <div key={first}>
        <dt>{weekdays[first]}{last !== first && '–' + weekdays[last]}</dt>
        <dd>{label || 'Closed'}</dd>
      </div>)}
    </dl>
  </div>
}

function FooterNavigation({ title, links }: { title: string; links: { to: string; label: string }[] }) {
  return <nav aria-label={title}>
    <h2>{title}</h2>
    <ul>{links.map(({ to, label }) => <li key={to}><Link to={to}>{label}</Link></li>)}</ul>
  </nav>
}

export function Footer() {
  // Keep pre-rendered HTML reproducible across calendar years for the deployment pin.
  const [year, setYear] = useState<number | null>(null)
  useEffect(() => setYear(new Date().getFullYear()), [])
  const publicOnly = usePublicRelease()
  const previewPolicies = !publicOnly && policyPreviewEnabled
  const { data: hours } = useQuery({
    queryKey: clinicHoursKey, queryFn: ({ signal }) => getClinicHours(signal),
    staleTime: 5 * 60_000, retry: false, enabled: !publicOnly,
  })

  return <footer className={styles.footer}>
    <div className={styles.inner}>
      <div className={styles.columns}>
        <section className={styles.brand} aria-label="Viva Derma">
          <Link to="/" className={styles.wordmark}>Viva Derma</Link>
          <p>Skin care with a personal touch.</p>
          {social.length > 0 && <ul className={styles.inlineLinks} aria-label="Social and email">
            {social.map(({ href, label }) => <li key={label}><a href={href}>{label}</a></li>)}
          </ul>}
        </section>
        <FooterNavigation title="Explore" links={explore} />
        <section aria-label="Contact the clinic">
          <h2>Contact</h2>
          <address>
            {clinicFooterDetails.address && <p>{clinicFooterDetails.address}</p>}
            {clinicContact.phone && <p><a href={'sms:' + clinicContact.phone}>Text {clinicContact.phoneLabel || clinicContact.phone}</a></p>}
            {clinicContact.email && <p><a href={'mailto:' + clinicContact.email}>{clinicContact.email}</a></p>}
          </address>
          {!publicOnly && hours && hours.weekly.some((day) => day.length > 0) && <OpeningHours hours={hours} />}
        </section>
        {publicOnly ? <FooterNavigation title="Website" links={[{ to: '/contact', label: 'Contact' }, { to: '/website-information', label: 'Website information' }]} /> : <FooterNavigation title="Account" links={account} />}
      </div>
      <div className={styles.bottom}>
        <small>© {year} Viva Derma</small>
        {previewPolicies ? <nav aria-label="Policy drafts">
          <ul className={styles.inlineLinks}>
            {policyLinks.map(({ to, label }) => <li key={to}><Link to={to}>{label} (draft)</Link></li>)}
          </ul>
        </nav> : policies.length > 0 && <nav aria-label="Legal">
          <ul className={styles.inlineLinks}>
            {policies.map(({ href, label }) => <li key={label}><a href={href}>{label}</a></li>)}
          </ul>
        </nav>}
      </div>
    </div>
  </footer>
}
