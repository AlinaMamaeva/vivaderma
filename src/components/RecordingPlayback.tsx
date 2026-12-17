import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import styles from './ComposerPanels.module.scss'

export function recordingTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

export function RecordingPlayback({ blob, url }: { blob: Blob; url: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [waveform, setWaveform] = useState<number[]>([])
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (typeof AudioContext === 'undefined') return
    let context: AudioContext
    try { context = new AudioContext() } catch { return }
    let active = true
    function release() {
      if (context.state !== 'closed') void context.close().catch(() => {})
    }
    void blob.arrayBuffer().then((bytes) => context.decodeAudioData(bytes)).then((decoded) => {
      if (!active) return
      const samples = decoded.getChannelData(0)
      const peaks = Array.from({ length: 36 }, (_, index) => {
        const start = Math.floor(index * samples.length / 36)
        const end = Math.floor((index + 1) * samples.length / 36)
        let peak = 0
        for (let sample = start; sample < end; sample += 1) peak = Math.max(peak, Math.abs(samples[sample]))
        return peak
      })
      const max = Math.max(...peaks)
      setDuration(decoded.duration)
      setWaveform(peaks.map((peak) => max ? peak / max : 0))
    }).catch(() => { /* Playback remains available for formats Web Audio cannot decode. */ }).finally(release)
    return () => { active = false; release() }
  }, [blob])

  function toggle() {
    const player = audio.current
    if (!player) return
    setError(false)
    if (player.paused) void player.play().catch(() => setError(true))
    else player.pause()
  }

  return <div className={styles.playback}>
    <audio ref={audio} src={url} preload="metadata" aria-label="Recording preview"
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onError={() => setError(true)} onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
      onDurationChange={(event) => {
        const length = event.currentTarget.duration
        if (Number.isFinite(length)) setDuration(length)
      }} />
    <button className={`${actions.secondary} ${styles.iconButton}`} type="button" onClick={toggle}
      aria-label={playing ? 'Pause recording preview' : 'Play recording preview'}>
      {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
    </button>
    <div className={styles.playbackTrack}>
      {waveform.length > 0 && <div className={styles.waveform} aria-hidden="true">
        {waveform.map((peak, index) => <span key={index}
          data-played={duration > 0 && index / waveform.length < position / duration}
          style={{ height: `${Math.max(8, peak * 100)}%` }} />)}
      </div>}
      {duration > 0 && <input className={styles.seek} type="range" aria-label="Recording playback position"
        aria-valuetext={recordingTime(position)} min={0} max={duration} step={0.05} value={Math.min(position, duration)}
        onChange={(event) => {
          if (!audio.current) return
          audio.current.currentTime = event.currentTarget.valueAsNumber
          setPosition(event.currentTarget.valueAsNumber)
        }} />}
    </div>
    <span className={styles.timer}>{recordingTime(position)}{duration > 0 && ` / ${recordingTime(duration)}`}</span>
    {error && <p role="alert">Could not play this recording. Try recording again.</p>}
  </div>
}
