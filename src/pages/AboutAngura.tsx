import portrait from '../assets/angura.jpeg'
import styles from './AboutAngura.module.scss'

export function AboutAngura() {
  return (
    <main className={styles.page}>
      <img className={styles.portrait} src={portrait} alt="Angura" width={1024} height={1536} />
      <div>
        <h1>Hi, I’m Angura.</h1>
        <p>
          My professional background is in dentistry, and I received my esthetics training at the Christine Valmy International School in New York City. I’ve also completed advanced training in acne care through Face Reality.
        </p>
        <p>
          At Viva Derma, I focus on acne-prone and sensitive skin, with an emphasis on calming visible redness, supporting the skin barrier, and building a skincare routine that fits your daily life.
        </p>
      </div>
    </main>
  )
}
