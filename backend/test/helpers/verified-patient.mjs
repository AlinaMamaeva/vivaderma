// Existing feature suites use fictional accounts whose email and, where needed, identity have been vetted.
export async function verifiedPatient(prisma, email, clinical = false) {
  const user = await prisma.user.update({
    where: { email }, data: { emailVerifiedAt: new Date() }, select: { id: true, patientProfile: { select: { id: true } } },
  })
  if (clinical) await prisma.messagingVerification.create({ data: {
    patientProfileId: user.patientProfile.id, linkedUserId: user.id, verifiedAt: new Date(),
  } })
}
