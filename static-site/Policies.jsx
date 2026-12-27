import styles from '../src/pages/PolicyPage.module.scss'
import { clinicContact } from '../src/clinicContact'

export function Privacy() {
  return <main className={styles.page}>
    <h1>Privacy Policy</h1>
    <p>Effective when Viva Derma opens online appointment requests to clients.</p>
    <p>Viva Derma provides cosmetic skincare services in New York. This policy covers our website, client accounts, inquiries and appointment requests.</p>
    <h2>Information we use</h2>
    <p>You can browse the public catalogue without signing in. Our host receives technical details such as your IP address, browser information and requested pages to deliver and protect the site. Catalogue searches run in your browser. The public site uses no advertising pixels or third-party analytics scripts.</p>
    <p>When you contact us, register or request an appointment, we use the information you provide, including your name, contact details, requested service, date and time, to respond, manage your account and arrange appointments. We use authentication records, security logs and necessary session cookies to protect access and prevent abuse.</p>
    <h2>Access and communication</h2>
    <p>Angura manages inquiries. We limit access to authorized personnel and service providers who need it for their work. Render hosts our website and portal. Resend processes account and appointment emails. We may disclose information as required by law. We do not sell personal information.</p>
    <p>Ordinary email and text notices exclude sensitive skincare details. Please do not send private photographs, health information, passwords or payment details by ordinary email or text. External links, email apps and social platforms have their own privacy practices.</p>
    <p>We require separate permission to take skincare photographs and to publish any image publicly. This booking portal does not accept private photographs or send client information to AI services.</p>
    <h2>Retention and requests</h2>
    <p>We keep active account information as needed, appointment history for three years, general inquiries for one year and security logs for one year, subject to applicable legal requirements and preservation obligations. Encrypted backup copies expire on our recovery schedule.</p>
    <p>Email <a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a> to request access, correction or deletion. We verify your identity before acting and explain any limits on what we can remove. Please keep your first message brief and leave out sensitive details.</p>
  </main>
}

export function Terms() {
  return <main className={styles.page}>
    <h1>Terms and Conditions</h1>
    <p>Effective when Viva Derma opens online appointment requests to clients.</p>
    <p>Angura is a New York licensed esthetician. Our facials and consultations focus on appearance and cosmetic skincare routines. Results vary. We do not diagnose medical conditions, prescribe medication or provide medical treatment. Please direct medical questions to a qualified healthcare professional.</p>
    <p>You must be 18 or older to register or request appointments online. For a minor, a parent or legal guardian must call <a href={`tel:${clinicContact.phone}`}>{clinicContact.phoneLabel}</a> to arrange the appointment and give consent. Use accurate information, keep your sign-in details private and use only your own account. Do not interfere with the site or attempt unauthorized access.</p>
    <p>Prices are in US dollars. Clients pay directly. We do not accept medical insurance or collect payments online. For the Pore-Clearing Facial, “Contact for pricing” means Angura will tell you the price directly before confirming your appointment.</p>
    <p>Please review the cancellation policy before requesting a time. A request is pending until Angura confirms it. Nothing in these terms limits rights that cannot be waived by law.</p>
    <h2>Appointment Cancellation Policy</h2>
    <p>Please give at least 24 hours’ notice before your confirmed appointment. Call <a href={`tel:${clinicContact.phone}`}>{clinicContact.phoneLabel}</a> or email <a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a> to cancel or request a different time. A $50 fee applies if you cancel with less than 24 hours’ notice or miss a confirmed appointment. Angura considers exceptions individually. We do not charge the fee automatically. Please wait for confirmation of any new time.</p>
    <h2>How to request an appointment</h2>
    <p>Choose Customized Facial ($180, 60 minutes), In-Person Acne Consultation &amp; Facial ($200, 75 minutes) or Pore-Clearing Facial (Contact for pricing, 60 minutes). Virtual Acne Consultation remains listed for information only. Requests for it are closed.</p>
    <p>Choose an available start time and submit your contact details. We normally offer Tuesday through Saturday, 10 AM to 5 PM New York time, at 30-minute intervals up to 60 days ahead. Same-day requests are welcome when time permits. Breaks and closures may affect availability.</p>
    <p>Angura reviews each request personally and responds the same day. Please wait for confirmation before visiting. For help, call <a href={`tel:${clinicContact.phone}`}>{clinicContact.phoneLabel}</a> or email {clinicContact.email}.</p>
  </main>
}
