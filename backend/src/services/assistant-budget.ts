import { z } from 'zod'
import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'
import type { Prisma } from '../generated/prisma/client.js'
import { estimate, fits, type Totals } from './assistant-cost.js'

const optional = z.number().int().min(0).max(2147483647).nullable()
export const limitsInput = z.strictObject({ textDaily: optional, voiceDaily: optional, dailyCents: optional, monthlyCents: optional })
const empty: Totals = { texts:0, recordings:0, inputTokens:0n, outputTokens:0n, audioMs:0n, heldMicros:0n }
async function usage(tx: Prisma.TransactionClient) {
  const day = new Date(new Date().toISOString().slice(0,10))
  const first = new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),1))
  const { id: _, ...limits } = await tx.assistantLimits.findUnique({ where:{ id:'clinic' } }) ??
    { id:'clinic', textDaily:null, voiceDaily:null, dailyCents:null, monthlyCents:null }
  const rows = await tx.assistantDay.findMany({ where:{day:{gte:first,lte:day}} })
  const month = {...empty}
  for (const r of rows) {
    month.texts += r.texts; month.recordings += r.recordings
    month.inputTokens += r.inputTokens; month.outputTokens += r.outputTokens
    month.audioMs += r.audioMs; month.heldMicros += r.heldMicros
  }
  return { limits, day, today:rows.find(r=>r.day.getTime()===day.getTime()) ?? empty, month }
}
function report(t: Totals) {
  return { texts:t.texts, recordings:t.recordings, minutes:Number(t.audioMs)/60000,
    tokens:Number(t.inputTokens+t.outputTokens), estimated:estimate(t)/1e6, reserved:Number(t.heldMicros)/1e6 }
}
export async function overview() {
  const {limits,today,month} = await prisma.$transaction(tx=>usage(tx))
  return {limits,today:report(today),month:report(month)}
}
export async function saveLimits(limits: z.infer<typeof limitsInput>, adminId:string) {
  await prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(740911)`
    await tx.assistantLimits.upsert({where:{id:'clinic'},create:{id:'clinic',...limits},update:limits})
    await tx.adminStatusChange.create({data:{resource:'WRITING_SETTINGS',adminId,recordId:'00000000-0000-4000-8000-000000000002',
      previousStatus:'SETTINGS',nextStatus:'UPDATED',changedFields:Object.keys(limits)}})
  })
}
// Serialize admission across workers, never hold a DB lock across network I/O.
// Unknown provider outcomes keep their reservation through the budget period.
export async function admit(kind:'text'|'voice', ms=0) {
  const hold = kind==='text' ? 10000 : Math.ceil(ms/1000)*75
  const day = await prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(740911)`
    const {limits,day,today,month}=await usage(tx)
    if (!fits(limits,today,month,kind,hold)) throw new HttpError(429,'PROVIDER_LIMIT','The configured AI limit has been reached.')
    const field = kind==='text'?'texts':'recordings'
    await tx.assistantDay.upsert({where:{day},create:{day,[field]:1,heldMicros:hold},
      update:{[field]:{increment:1},heldMicros:{increment:hold}}})
    return day
  })
  return async (inputTokens=0,outputTokens=0)=>{
    await prisma.assistantDay.update({where:{day},data:{heldMicros:{decrement:hold},audioMs:{increment:ms},
      inputTokens:{increment:inputTokens},outputTokens:{increment:outputTokens}}})
  }
}
