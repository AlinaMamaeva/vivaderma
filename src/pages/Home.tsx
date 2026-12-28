import { Link } from "react-router";
import portrait from "../assets/angura-hero.png";
import styles from "./Home.module.scss";

export function Home() {
  return (
    <main className={styles.hero}>
      <section className={styles.copy} aria-labelledby="hero-title">
        <h1 id="hero-title">Skincare with a<br /> Personal Touch</h1>
        <p>Because your skin deserves care as unique as you are.</p>
        <Link className={styles.learnMore} to="/about-angura">
          Learn More
        </Link>
      </section>
      <div className={styles.portrait}>
        <img src={portrait} alt="Angura" width={1105} height={1423} />
      </div>
    </main>
  );
}
