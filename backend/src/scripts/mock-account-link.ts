import { environment as env } from '../config/environment.js'
import { prisma } from '../config/database.js'
import { findPendingMockInvitations } from '../services/patient-invitations.js'
import { accountEmailMode, accountEmailTemplate, currentAccountDigest } from '../services/account-email.js'

const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
class LocalLinkError extends Error {}

async function main() {
  const [address, action] = process.argv.slice(2)
  const kind = action === 'verify' ? 'VERIFY' : action === 'reset' ? 'RESET' : action === 'invite' ? 'INVITE' : action === 'register' ? 'REGISTER' : null
  const email = address?.trim().toLowerCase()
  if (!email || !/^[^@\s]+@[^@\s]+\.test$/.test(email) || !kind) {
    throw new LocalLinkError('Usage: npm run dev:account-link -- patient@example.test verify|reset|invite|register')
  }
  if (process.env.NODE_ENV !== 'development' || accountEmailMode() !== 'mock' ||
    !env.ACCOUNT_EMAIL_ORIGIN || !loopback.has(new URL(env.ACCOUNT_EMAIL_ORIGIN).hostname) ||
    !loopback.has(new URL(env.DATABASE_URL).hostname)) {
    throw new LocalLinkError('Account links are available only with the development mock on a loopback origin and database.')
  }

  const invitations = kind === 'INVITE' ? await findPendingMockInvitations(email) : []
  if (invitations.length > 1) {
    throw new LocalLinkError('More than one active invitation matches this address. In Admin → Patients → Account Linking, retain only the intended invitation.')
  }
  const record = kind === 'INVITE' ? invitations[0] : await prisma.accountAction.findFirst({
    where: { email, kind, state: 'PENDING', expiresAt: { gt: new Date() }, ...(kind === 'REGISTER' ? { userId: null } : { user: { role: 'PATIENT', email } }) },
    orderBy: { createdAt: 'desc' },
  })
  if (!record || !currentAccountDigest(record)) {
    throw new LocalLinkError(kind === 'INVITE'
      ? 'No valid pending mock invitation. In Admin → Patients → Account Linking, use Send invitation or Resend invitation for the intended profile.'
      : 'No active mock link. Request a new link in the browser first.')
  }
  const link = accountEmailTemplate(record).text.split('\n').find(line => line.startsWith(env.ACCOUNT_EMAIL_ORIGIN + '/'))
  if (!link) throw new LocalLinkError('The mock email did not contain an account link.')
  console.log(link)
}

try {
  await main()
} catch (error) {
  // Database errors can contain connection details.
  console.error(error instanceof LocalLinkError ? error.message : 'Could not read the local mock link.')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
