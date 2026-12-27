import { Link } from 'react-router'
import styles from './PolicyPage.module.scss'

export function SiteInformation() {
  return <main className={styles.page}>
    <h1>Website information</h1>
    <p>Explore Viva Derma’s skincare products and treatment information. Visit the <a href="https://portal.vivadermaclinic.com/login">patient portal</a> for accounts and appointment requests. Online purchases and payments remain unavailable.</p>
    <p>For general questions about products or appointments, please use the contact information on our <Link to="/contact">Contact page</Link>.</p>
    <p>Please do not send medical records, payment card details or other sensitive information through general contact channels.</p>
    <Link to="/shop">Browse skincare products</Link>
  </main>
}

export function PurchasingUnavailable() {
  return <main className={styles.page}>
    <h1>Online purchasing is unavailable</h1>
    <p>You can browse the product catalog, but online orders and payments are currently unavailable.</p>
    <p><Link to="/shop">Browse skincare products</Link> · <Link to="/contact">Contact Viva Derma</Link></p>
  </main>
}

export function PageUnavailable() {
  return <main className={styles.page}>
    <h1>Page unavailable</h1>
    <p><Link to="/">Return home</Link> or <Link to="/contact">contact Viva Derma</Link> for general information.</p>
  </main>
}
