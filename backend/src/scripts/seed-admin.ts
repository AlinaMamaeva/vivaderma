import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { registerSchema } from '../schemas/auth.js'
import { hashPassword } from '../services/auth.js'

async function seedAdmin() {
  const result = registerSchema.safeParse({
    fullName: process.env.ADMIN_FULL_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  if (!result.success) {
    console.error('Set ADMIN_FULL_NAME, ADMIN_EMAIL and ADMIN_PASSWORD. The password must have at least 12 characters and at most 72 UTF-8 bytes.')
    process.exitCode = 1
    return
  }

  const { fullName, email, password } = result.data
  try {
    await prisma.user.create({
      data: { fullName, email, passwordHash: await hashPassword(password), role: 'ADMIN' },
      select: { id: true },
    })
    console.log('Administrator created.')
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const existing = await prisma.user.findUnique({ where: { email }, select: { role: true } })
    if (existing?.role === 'ADMIN') {
      console.log('Administrator already exists. Existing credentials were preserved.')
    } else {
      console.error('This email belongs to an existing patient. Use a different email for the administrator.')
      process.exitCode = 1
    }
  }
}

try {
  await seedAdmin()
} catch (error) {
  console.error('Administrator seed failed:', error instanceof Error ? error.name : 'Unknown error')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
