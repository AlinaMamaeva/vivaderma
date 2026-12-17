import logo from '../assets/face-reality-logo.png'
import styles from './Partners.module.scss'

export function Partners() {
  return (
    <main className={styles.page}>
      <h1>Our Partners</h1>
      <a className={styles.partner} href="https://facerealityskincare.com/">
        <img src={logo} alt="Face Reality" width={600} height={142} />
      </a>
    </main>
  )
}
