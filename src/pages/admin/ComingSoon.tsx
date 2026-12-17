import styles from './AdminPages.module.scss'

export function AdminComingSoon({ title }: { title: string }) {
  return (
    <>
      <h1 className={styles.heading}>{title}</h1>
      <section className={styles.card}><p>Coming soon.</p></section>
    </>
  )
}
