import { t } from './i18n.ts'
import { useRun, type Replay } from './store.ts'
import { duration, runDate } from './view.ts'

export function ReplayBar({ replay }: { replay: Replay }) {
  useRun(replay)
  const start = replay.times[0]!
  const real = replay.times.at(-1)! - start
  const elapsed = replay.now() - start
  return (
    <section className="replay" aria-label={t('recording')}>
      <p><strong>{t('recording')}</strong> {t('recordingInfo', { date: runDate(replay.recording.run), time: duration(real) })} <span className="dim">{replay.cuts.length > 0 && t('skipped')}</span></p>
      <div className="row">
        <button type="button" className="primary" onClick={() => replay.toggle()}>{t(replay.playing ? 'replayPause' : 'play')}</button>
        <div className="track">
          <div aria-hidden="true">{replay.cuts.map((c, i) => <i key={i} style={{ left: `${(c.at / replay.total) * 100}%` }} />)}</div>
          <input type="range" min={0} max={replay.total} step={100} value={replay.position} aria-label={t('position')} aria-valuetext={`${duration(elapsed)} / ${duration(real)}`} onChange={(e) => replay.seek(Number(e.target.value))} />
        </div>
        <span className="num">{duration(elapsed)} / {duration(real)}</span>
        <label className="inline">{t('speed')}<select value={replay.speed} onChange={(e) => replay.setSpeed(Number(e.target.value))}>{[1, 2, 8, 32].map((n) => <option key={n} value={n}>{n}×</option>)}</select></label>
      </div>
    </section>
  )
}
