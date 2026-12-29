import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { usePublicRelease } from '../context/ReleaseContext'
import { getCatalog, treatmentImageUrl } from '../services/api/clinicManagement'
import styles from './Treatments.module.scss'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 })

export function Treatments({ program }: { program: 'all' | 'acne' }) {
  const publicOnly = usePublicRelease()
  const catalog = useQuery({
    queryKey: ['treatments', 'page', program],
    queryFn: ({ signal }) => getCatalog(program, signal),
  })

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <h1>{program === 'all' ? 'All Treatments' : 'Acne Program'}</h1>
        {publicOnly && <p>Listed prices are in USD. Virtual Acne Consultation is currently unavailable for booking. <a href="https://portal.vivadermaclinic.com/book-appointment">Check availability</a>. <Link to="/contact">Contact Viva Derma</Link> for general information.</p>}
        {catalog.isPending && <p role="status">Loading treatments…</p>}
        {catalog.isError && <p role="alert">Treatments could not be loaded. <button type="button" onClick={() => void catalog.refetch()}>Try again</button></p>}
        {catalog.isSuccess && !catalog.data.length && <p>No treatments are available in this section.</p>}
        <div className={styles.cards}>
          {catalog.data?.map(({ id, name, priceCents, duration, summary, details, preparation, aftercare, hasImage }) => {
            const booking = program === 'acne' && id === 'in-person-acne'
              ? 'Book an In-Person Consultation'
              : program === 'acne' && id === 'virtual-acne' ? 'Book a Virtual Consultation' : 'Book Now'
            return (
              <article className={styles.card} key={id}>
                {hasImage && <img className={styles.image} src={treatmentImageUrl(id, false, catalog.dataUpdatedAt)} alt={`Treatment image for ${name}`} loading="lazy" />}
                <div className={styles.cardHeading}>
                  <h2>{name}</h2>
                  <span className={styles.price}>{duration} min{priceCents === null ? ' · Contact for pricing' : ` · ${currency.format(priceCents / 100)}`}</span>
                </div>
                {summary && <p>{summary}</p>}
                {(details || (!publicOnly && (preparation || aftercare))) && <details className={styles.details}>
                  <summary aria-label={`Read more about ${name}`}>Read more</summary>
                  {details && <p>{details}</p>}
                  {!publicOnly && preparation && <p><strong>Preparation</strong><br />{preparation}</p>}
                  {!publicOnly && aftercare && <p><strong>Aftercare</strong><br />{aftercare}</p>}
                </details>}
                {!publicOnly && <Link className={styles.booking} to={`/book-appointment?treatment=${id}`} aria-label={`${booking} — ${name}`}>
                  {booking}
                </Link>}
              </article>
            )
          })}
        </div>
      </div>
    </main>
  )
}
