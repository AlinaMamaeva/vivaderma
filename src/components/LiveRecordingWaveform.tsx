import { useEffect, useRef } from 'react'
import styles from './ComposerPanels.module.scss'

export function LiveRecordingWaveform({ stream }: { stream: MediaStream }) {
  const bars = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!bars.current || typeof AudioContext === 'undefined') return
    let context: AudioContext | undefined
    let frame = 0
    try {
      context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      void context.resume().catch(() => {})
      const samples = new Uint8Array(analyser.fftSize)
      const columns = [...bars.current.children] as HTMLElement[]
      function draw() {
        analyser.getByteTimeDomainData(samples)
        columns.forEach((bar, index) => {
          const start = Math.floor(index * samples.length / columns.length)
          const end = Math.floor((index + 1) * samples.length / columns.length)
          let peak = 0
          for (let i = start; i < end; i += 1) peak = Math.max(peak, Math.abs(samples[i] - 128))
          bar.style.height = `${Math.max(8, peak / 128 * 100)}%`
        })
        frame = requestAnimationFrame(draw)
      }
      draw()
    } catch { /* Recording itself is available without a waveform. */ }
    return () => {
      cancelAnimationFrame(frame)
      if (context && context.state !== 'closed') void context.close().catch(() => {})
    }
  }, [stream])

  return <div ref={bars} className={styles.waveform} aria-hidden="true">
    {Array.from({ length: 36 }, (_, index) => <span key={index} style={{ height: '8%' }} />)}
  </div>
}
