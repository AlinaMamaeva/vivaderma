import styles from '../src/pages/PolicyPage.module.scss'
import { clinicContact } from '../src/clinicContact'

export function Privacy() {
  return <main className={styles.page}>
    <h1>Privacy Policy</h1>
    <p>This policy explains what happens when you visit Viva Derma’s informational website or use its contact links. It does not cover consultations, treatments or clinical records.</p>
    <h2>When you visit</h2>
    <p>You can browse treatment descriptions, prices and public documents without signing in. The informational site links to a separate patient portal. When you use the portal, Viva Derma processes account and contact details, sign-in and security records, and appointment requests including your selected treatment and time. The portal uses session cookies for authentication. Render hosts the portal and Resend processes transactional email for account security and appointment updates.</p>
    <p>Render hosts the site. To send pages, images and documents to your browser, the hosting network receives technical information such as your IP address, the requested web address and browser request headers. The network may process this information to deliver content, maintain availability and protect against abuse.</p>
    <h2>Search, cookies and analytics</h2>
    <p>Catalogue searches and filters run in your browser. The site does not send your search terms to a server. The website code does not set tracking cookies or include advertising pixels or third-party analytics scripts. Your browser may store copies of public files to load them faster.</p>
    <h2>Messages and external links</h2>
    <p>Angura administers this website and handles customer inquiries for Viva Derma. Our email and text links open a separate app on supported devices. Opening a link does not send a message. If you choose to send one, Angura may receive your name, contact details, message and attachments. Social platforms may also display your profile information.</p>
    <p>Email services, mobile carriers, social platforms and linked websites may process information under their own privacy policies. Visiting an external link takes you outside this website.</p>
    <p>Please keep inquiries general. Do not send medical records, skin photographs, identification documents, payment details or other sensitive information through general contact channels.</p>
    <h2>Privacy questions</h2>
    <p>For questions about this website or how an inquiry is handled, email Angura at <a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a>. You can ask how a message will be kept or shared before sending any details. Please leave sensitive information out of your request.</p>
  </main>
}

export function Terms() {
  return <main className={styles.page}>
    <h1>Terms and Conditions</h1>
    <p>These terms cover use of Viva Derma’s informational website. You can browse treatment descriptions and listed prices and find ways to make a general inquiry.</p>
    <h2>Skincare information</h2>
    <p>The content is general information. It cannot determine whether a treatment is suitable for you or replace individual advice from a qualified healthcare professional. Results can vary.</p>
    <h2>Prices and availability</h2>
    <p>Listed prices are in U.S. dollars. A treatment with no displayed price is not necessarily free. Please confirm current pricing, duration, availability and suitability before making arrangements.</p>
    <h2>Appointments and purchases</h2>
    <p>Use your own email address and keep your sign-in details private. Appointment requests through the patient portal require clinic confirmation. Online orders and payments are unavailable. Selecting a contact link does not reserve an appointment or confirm a change. For an existing appointment, refer to your booking confirmation or contact the person who arranged it.</p>
    <p>These website terms do not set cancellation fees, deposit requirements, shipping charges or refund conditions for arrangements made outside the website.</p>
    <h2>Using the website</h2>
    <p>Please use the site lawfully. Do not interfere with its operation, attempt to access private systems or misrepresent your affiliation with Viva Derma. Public access to a photograph, certificate, logo or other material does not itself grant permission to reuse it. Obtain permission from the relevant rights holder where required.</p>
    <h2>External services and questions</h2>
    <p>External websites and messaging services have their own terms and privacy practices. For questions about these terms, email <a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a> or text <a href={`sms:${clinicContact.phone}`}>{clinicContact.phoneLabel}</a>. Please do not send medical or payment information through general contact channels.</p>
    <p>Nothing in these terms limits rights that cannot be waived under applicable law.</p>
  </main>
}
