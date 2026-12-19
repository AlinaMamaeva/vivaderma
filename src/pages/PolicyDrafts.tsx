import { Link, useLocation } from 'react-router'
import { clinicContact } from '../clinicContact'
import { policyLinks } from './policyPaths'
import { PageUnavailable } from './SiteInformation'
import styles from './PolicyPage.module.scss'

const drafts: Record<string, { heading: string; text: string }[]> = {
  '/privacy-policy': [
    { heading: 'Public website', text: 'Viva Derma’s Release 1 website is a browsing and general information service. Online purchases, account registration and appointment booking are disabled in this release.' },
    { heading: 'Website requests and security', text: 'The website uses request information, including IP-based rate limiting, to protect availability and prevent abuse. Application security and operational logging are used to support the service. Hosting, retention, analytics and applicable privacy rights require confirmation before publication.' },
    { heading: 'General contact and clinical information', text: 'The website provides existing email, text and Instagram contact details for general inquiries. Contact channels are separate from any approved clinical system. Please avoid sending medical records, payment card details or other sensitive information through general contact channels.' },
    { heading: 'Privacy questions', text: 'The business identity responsible for personal information, the privacy contact, data handling and rights request process require owner review before this policy is published.' },
  ],
  '/terms-and-conditions': [
    { heading: 'Scope of this website', text: 'Release 1 provides information about Viva Derma, skincare products and publicly listed treatments. Visitors can browse the site and find contact information.' },
    { heading: 'Online purchasing and appointments', text: 'Online order placement, payment, patient account registration and appointment booking are unavailable in this release. Separate approved terms will apply to future retail purchases and medical or clinical services.' },
    { heading: 'Information and availability', text: 'Product and treatment information reflects existing catalog content. The owner must confirm the descriptions, service scope, eligibility, pricing and business terms before publication and before accepting orders or appointments online.' },
  ],
  '/refund-return-policy': [
    { heading: 'Retail products', text: 'This draft concerns skincare retail purchases. Release 1 does not process online orders or payments through the website.' },
    { heading: 'Returns and refunds', text: 'Return eligibility, exclusions, time limits, procedures, refund methods and costs require owner approval before online sales begin. No return or refund entitlement, restriction or deadline is proposed in this draft.' },
    { heading: 'Separate service policies', text: 'Appointment cancellations, rescheduling and any service payments require a separate approved policy. For general questions about existing purchases, use the contact details below.' },
  ],
  '/shipping-policy': [
    { heading: 'Retail delivery', text: 'Release 1 offers product browsing. Online order placement and fulfillment through this website are unavailable.' },
    { heading: 'Shipping and collection', text: 'The owner must confirm available destinations, shipping and collection methods, charges, dispatch and delivery estimates, tracking and procedures for missing or damaged parcels before publication. No rates or delivery guarantees are proposed.' },
  ],
  '/appointment-cancellation-policy': [
    { heading: 'Appointment policies', text: 'This draft concerns clinic appointments and is separate from retail shipping, return and refund policies.' },
    { heading: 'Existing appointments', text: 'Online appointment booking, rescheduling and cancellation are unavailable through Release 1. For a question about an existing appointment, contact Viva Derma through the published contact details.' },
    { heading: 'Cancellation terms', text: 'Notice periods, cancellation methods, late arrivals, missed appointments, deposits, fees and any applicable refunds require owner approval before publication. No cancellation fee, notice period or deadline is proposed.' },
  ],
}

export function PolicyDraftPage() {
  const { pathname } = useLocation()
  const policy = policyLinks.find(({ to }) => to === pathname)
  const sections = drafts[pathname]
  if (!policy || !sections) return <PageUnavailable />
  return <main className={styles.page}>
    <h1>{policy.label}</h1>
    <p className={styles.notice}>Draft for Angura’s approval. This policy is unpublished and requires review before use.</p>
    {sections.map(({ heading, text }) => <section key={heading}>
      <h2>{heading}</h2>
      <p>{text}</p>
    </section>)}
    <section>
      <h2>Contact information</h2>
      <p><a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a><br />
        <a href={`sms:${clinicContact.phone}`}>Text {clinicContact.phoneLabel}</a></p>
      <Link to="/contact">Contact Viva Derma</Link>
    </section>
  </main>
}
