import styles from './Diplomas.module.scss'

const credentials = [
  { title: 'Esthetics Diploma', preview: 'sihual.jpg', original: 'sihual.pdf' },
  { title: 'Microdermabrasion', preview: 'christine-valmy.jpg', original: 'christine-valmy.pdf' },
  { title: 'Laser Hair Reduction', preview: 'christine-valmy-2.jpg', original: 'christine-valmy-2.pdf' },
  { title: 'Basic Makeup Artistry', preview: 'christine-varmy.jpg', original: 'christine-varmy.pdf#page=1' },
  { title: 'Advanced Makeup Artistry', preview: 'christine-varmy-page-2.jpg', original: 'christine-varmy.pdf#page=2' },
  { title: 'Skin Expert 3.0', preview: 'skin-expert.png', original: 'skin-expert.png' },
]

const assetDirectory = `${import.meta.env.BASE_URL}diplomas/`

export function Diplomas() {
  return (
    <main className={styles.page}>
      <h1>Diplomas &amp; Certificates</h1>
      <ul className={styles.gallery}>
        {credentials.map(({ title, preview, original }) => (
          <li key={preview}>
            <a className={styles.document} href={assetDirectory + original} target="_blank" rel="noopener noreferrer">
              <span className={styles.preview}>
                <img src={assetDirectory + preview} alt="" loading="lazy" />
              </span>
              <span className={styles.caption}>
                {title}
                <span className={styles.action}>View {original.includes('.pdf') ? 'PDF' : 'image'} (new tab)</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  )
}
