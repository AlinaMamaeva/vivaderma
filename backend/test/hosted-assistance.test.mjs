import test from 'node:test'
import assert from 'node:assert/strict'
import { hostedAssistance } from '../src/config/hosted-assistance.ts'
import { estimate, fits } from '../src/services/assistant-cost.ts'

const portal = { PATIENT_BOOKING_ONLY:'true', CLIENT_SKINCARE_ENABLED:'false',
  WRITING_PATIENT_DATA_APPROVED:'false', WRITING_CLINICAL_ENABLED:'false' }
const text = { HOSTED_CLAUDE_ENABLED:'true', WRITING_PROVIDER:'claude', ANTHROPIC_API_KEY:'placeholder',
  CLAUDE_DATA_APPROVED:'true', WRITING_EXTERNAL_APPROVED:'true', WRITING_NONCLINICAL_ENABLED:'true' }
const voice = { HOSTED_TRANSCRIPTION_ENABLED:'true', VOICE_PROVIDER:'openai', OPENAI_API_KEY:'placeholder',
  OPENAI_PROJECT_ID:'placeholder', VOICE_EXTERNAL_APPROVED:'true', VOICE_DATA_APPROVED:'true',
  VOICE_RECORDING_APPROVED:'true', VOICE_MAX_SECONDS:300 }
const check = settings => hostedAssistance({...portal,...settings},true)
test('independent flags outside Phase 2',()=>{
  assert.deepEqual(check({}),{text:false,voice:false})
  assert.deepEqual(check(text),{text:true,voice:false})
  assert.deepEqual(check(voice),{text:false,voice:true})
  assert.deepEqual(check({...text,...voice}),{text:true,voice:true})
})
test('reject missing credentials, client access or scribe',()=>{
  for (const config of [text,voice]) {
    for (const key of Object.keys(config).filter(k=>/APPROVED|API_KEY|PROJECT_ID/.test(k)))
      assert.throws(()=>check({...config,[key]:undefined}))
    for (const key of ['WRITING_PATIENT_DATA_APPROVED','WRITING_CLINICAL_ENABLED','CLAUDE_SCRIBE_ENABLED'])
      assert.throws(()=>check({...config,[key]:'true'}))
    assert.throws(()=>hostedAssistance({...portal,...config},false))
  }
})
const limits = { textDaily:null,voiceDaily:null,dailyCents:null,monthlyCents:null }
const day = { texts:2000,recordings:500,inputTokens:1000000n,outputTokens:1000000n,audioMs:300000n,heldMicros:7500n }
test('estimate text and five minutes of speech separately from reservations',()=>assert.equal(estimate(day),622500))
test('uncapped by default, independent optional limits and zero stop',()=>{
  assert.ok(fits(limits,day,day,'text',10000))
  assert.ok(!fits({...limits,textDaily:2000},day,day,'text',10000))
  assert.ok(fits({...limits,textDaily:0},day,day,'voice',22500))
  assert.ok(!fits({...limits,voiceDaily:0},day,day,'voice',22500))
})
test('daily and monthly budgets include concurrent reservations',()=>{
  assert.ok(fits({...limits,dailyCents:64},day,day,'text',10000))
  assert.ok(!fits({...limits,dailyCents:63},day,day,'text',10000))
  assert.ok(!fits({...limits,monthlyCents:64},day,{...day,texts:2001,heldMicros:17500n},'text',10000))
})
