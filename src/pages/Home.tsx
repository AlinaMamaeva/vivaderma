import { Link } from "react-router";
import portrait from "../assets/angura-hero-1105.webp";
import smallPortrait from "../assets/angura-hero-560.webp";
import styles from "./Home.module.scss";

export function Home() {
  return (
    <main className={styles.hero}>
      <section className={styles.copy} aria-labelledby="hero-title">
        <h1 id="hero-title">Skincare with a<br /> Personal Touch</h1>
        <p>Because your skin deserves care as unique as you are.</p>
        <Link className={styles.learnMore} aria-label="Learn more about Angura" to="/about-angura">
          Learn More
        </Link>
      </section>
      <div className={styles.portrait}>
        <img src={portrait} srcSet={`${smallPortrait} 560w, ${portrait} 1105w`}
          sizes="(max-width: 42rem) 100vw, 46vw" fetchPriority="high"
          alt="Angura, licensed esthetician at Viva Derma" width={1105} height={1423} />
      </div>
    </main>
  );
}
