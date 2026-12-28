import assert from 'node:assert/strict'

export async function verifyCare({call, prisma, inbox, processAccountEmails, useCookie, secret}) {
  const {saveVisit, publishVisit, savePlan, publishPlan} = await import('../dist/services/clinical.js')
  const {startConversation, sendMessage} = await import('../dist/services/patient-messaging.js')
  const {enqueueAccountEmail} = await import('../dist/services/account-email.js')
  const owner = await prisma.user.findFirstOrThrow({where:{role:'ADMIN'}})
  const staff = {id:owner.id,role:'ADMIN'}
  const deliver = async () => {
    await prisma.accountEmailJob.updateMany({where:{status:'PENDING'},data:{dueAt:new Date(0)}})
    await processAccountEmails()
  }
  await call('/api/ready',200)
  assert.deepEqual(await (await call('/api/site-mode',200)).json(), {
    bookingPreview:true,clinicalPreview:true,photoPreview:true,messagingPreview:true,clientSkincare:true,publicOnly:false})
  await call('/api/account/visits',401)
  for (const path of ['account/sms','admin/sms','shop','checkout/options','admin/writing']) await call('/api/'+path,404)
  const email = 'client@example.test'
  const action = await enqueueAccountEmail(prisma,{kind:'REGISTER',email})
  const {deriveAccountToken} = await import('../dist/services/account-email.js')
  const result = await call('/api/auth/register/complete',201,{token:deriveAccountToken(action.id,'REGISTER',email),fullName:'Demo Client',password:secret()})
  useCookie(result.headers.get('set-cookie').split(';')[0])
  await call('/api/admin/patients',403)
  await call('/api/account/appointments',200)
  for (const key of ['visits','care-plans','photos','routine']) await call('/api/account/'+key,403)
  const profile = await prisma.patientProfile.findFirstOrThrow({where:{user:{email}}})
  const id = profile.id
  await enqueueAccountEmail(prisma,{kind:'INVITE',email,patientId:id})
  await deliver()
  await prisma.accountAction.updateMany({where:{kind:'INVITE'},data:{state:'REVOKED'}})
  await enqueueAccountEmail(prisma,{kind:'INVITE',email:'wrong@example.test',patientId:id})
  await deliver()
  assert.equal(inbox.length,1)
  assert.match(inbox[0].text,/accept-invitation/)
  await assert.rejects(startConversation(id,owner.id))
  // Synthetic verified-identity fixture only. Production linking uses the existing staff challenge.
  await prisma.messagingVerification.create({data:{patientProfileId:id,linkedUserId:profile.userId,verifiedAt:new Date()}})
  const visit=await saveVisit(id,owner.id,{visitDate:'2026-12-01',reason:'Test',skinAssessment:'Synthetic',
    treatment:'Example',progress:'Test',recommendations:'Example',privateNote:'STAFF_ONLY'})
  const visits=async()=> (await call('/api/account/visits',200)).json()
  assert.deepEqual(await visits(),[])
  await publishVisit(id,owner.id,visit.id)
  const published=await visits()
  assert.equal(published.length,1)
  assert.ok(!JSON.stringify(published).includes('STAFF_ONLY'))
  const plan=await savePlan(id,owner.id,{title:'Demo',visitRecordId:visit.id,instructions:'Sample',precautions:'Demo',
    morning:[{product:'Sample',frequency:'Daily',amount:'Test',instructions:'Demo'}],evening:[]})
  await publishPlan(id,owner.id,plan.id)
  assert.equal((await (await call('/api/account/care-plans',200)).json()).length,1)
  await call('/api/account/photos',200)
  const thread=await startConversation(id,owner.id)
  await sendMessage(staff,thread.id,{content:'Private example',requestId:crypto.randomUUID()})
  await call('/api/account/messages/conversation',200)
  const notices=await (await call('/api/notifications',200)).json()
  assert.equal(notices.unread,3)
  assert.ok(!JSON.stringify(notices).includes('Private example'))
  console.log('Phase 2 restricted routes, identity, invitation, publication, messaging and notification checks passed')
}
