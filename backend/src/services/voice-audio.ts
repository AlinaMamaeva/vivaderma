import { spawn, spawnSync } from 'node:child_process'
import { environment } from '../config/environment.js'
import { HttpError } from '../middleware/errors.js'

export const maxAudioBytes = 8 * 1024 * 1024
const sampleRate = 16000
const tools = { ffmpeg: environment.VOICE_FFMPEG_PATH, ffprobe: environment.VOICE_FFPROBE_PATH }
const toolEnvironment = { PATH: process.env.PATH, LC_ALL: 'C' }
let available: boolean | undefined
export function audioToolsAvailable() {
  return available ??= Object.values(tools).every((tool) =>
    spawnSync(tool, ['-version'], { env: toolEnvironment, timeout: 1_000, stdio: 'ignore' }).status === 0)
}

function unsupported() {
  return new HttpError(415, 'VOICE_FORMAT', 'Choose a supported audio recording (WebM, Ogg, MP4 or WAV).')
}

function inputFormat(audio: Buffer, contentType: string) {
  const mime = contentType.toLowerCase().split(';')[0]
  const header = audio.toString('ascii', 0, 12)
  if (audio.length < 12) throw unsupported()
  if (mime === 'audio/webm' && audio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'matroska'
  if (mime === 'audio/ogg' && header.startsWith('OggS')) return 'ogg'
  if (['audio/mp4', 'audio/x-m4a'].includes(mime) && header.slice(4, 8) === 'ftyp') return 'mov'
  if (['audio/wav', 'audio/wave', 'audio/x-wav'].includes(mime) && header.startsWith('RIFF') && header.slice(8) === 'WAVE') return 'wav'
  throw unsupported()
}

function runAudioTool(tool: keyof typeof tools, args: string[], input: Buffer, limit: number, signal: AbortSignal, overflow: HttpError) {
  return new Promise<Buffer>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const process = spawn(tools[tool], args, { env: toolEnvironment, stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    let size = 0
    let failure: unknown
    const stop = (error: unknown) => {
      failure ??= error
      process.kill('SIGKILL')
    }
    const abort = () => stop(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => stop(new HttpError(400, 'VOICE_INVALID_AUDIO', 'Audio could not be decoded within the processing limit.')), 12_000)
    process.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) stop(overflow)
      else if (!failure) chunks.push(chunk)
    })
    process.stdin.on('error', () => { /* The decoder may close its input when it rejects the recording. */ })
    process.on('error', () => { failure ??= new HttpError(503, 'VOICE_UNAVAILABLE', 'Audio processing is unavailable.') })
    process.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      clearTimeout(timer)
      if (failure || code !== 0) {
        for (const chunk of chunks) chunk.fill(0)
        reject(failure ?? new HttpError(400, 'VOICE_INVALID_AUDIO', 'This audio recording is malformed.'))
      } else {
        const output = Buffer.concat(chunks, size)
        for (const chunk of chunks) chunk.fill(0)
        resolve(output)
      }
    })
    process.stdin.end(input)
  })
}

export async function normalizeAudio(input: Buffer, type: string, limitSeconds: number, signal: AbortSignal) {
  const format = inputFormat(input, type)
  const inputArgs = ['-protocol_whitelist', 'pipe', '-f', format, '-max_alloc', '33554432', '-i', 'pipe:0']
  const invalid = new HttpError(400, 'VOICE_INVALID_AUDIO', 'This audio recording is malformed.')
  const probe = await runAudioTool('ffprobe', [
    '-v', 'error', ...inputArgs, '-show_entries', 'stream=codec_type,codec_name', '-of', 'json',
  ], input, 8192, signal, invalid)
  try {
    const info = JSON.parse(probe.toString()) as { streams?: { codec_type: string; codec_name: string }[] }
    const stream = info.streams?.[0]
    if (info.streams?.length !== 1 || stream?.codec_type !== 'audio'
      || !['opus', 'vorbis', 'aac', 'pcm_s16le'].includes(stream.codec_name)) throw unsupported()
  } finally {
    probe.fill(0)
  }
  const maxSamples = limitSeconds * sampleRate
  const durationError = new HttpError(400, 'VOICE_DURATION', 'The recording exceeds the allowed duration.')
  const pcm = await runAudioTool('ffmpeg', [
    '-v', 'error', '-xerror', '-err_detect', 'explode', '-threads', '1', ...inputArgs,
    '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-t', String(limitSeconds + 1), '-af', 'aresample=async=1:first_pts=0',
    '-ac', '1', '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
  ], input, maxSamples * 2, signal, durationError)
  try {
    if (pcm.length < sampleRate / 5 || pcm.length % 2) throw invalid
    // Build a fresh WAV without container tags, original names, or metadata.
    const wav = Buffer.alloc(44 + pcm.length)
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + pcm.length, 4); wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28)
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36)
    wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44)
    return wav
  } finally {
    pcm.fill(0)
  }
}
