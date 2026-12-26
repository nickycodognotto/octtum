import type { Phase } from './view.ts'
import type { RunState } from '../core/state.ts'
import { act } from './api.ts'
import { locale, say, t } from './i18n.ts'
import { Confirm, Copy, Problem, State, useAction } from './parts.tsx'
import { PHASE, runDate } from './view.ts'
import type { RunView } from './store.ts'

export const titleOf = (state: RunState) => state.comparison?.question ?? state.comparison?.name ?? (state.definitions.length === 1 ? state.definitions[0]!.title : t('runOf', { date: runDate(state.id) }))

/** Name, state and controls of a run. A recording has no controls, and a run of a terminal shows its command. */
export function RunHeader({ view, phase, recording, primary }: { view: RunView; phase: Phase; recording: boolean; primary: boolean }) {
  const state = view.state!
  const { busy, error, run } = useAction()
  const go = (action: string) => run(() => act(state.id, action))
  const here = view.control === 'here'
  const limit = /usage limit/.test(state.reason ?? '')
  return (
    <header className="run-head">
      <div className="row between">
        <div><h1>{titleOf(state)}</h1><State look={PHASE[phase]} /></div>
        {!recording && view.control !== 'terminal' && <div className="row">
          {here && phase === 'running' && <button type="button" disabled={busy} onClick={() => go('pause')}>{t('pause')}</button>}
          {(phase === 'paused' || phase === 'interrupted') && <button type="button" className={primary ? 'primary' : ''} disabled={busy} onClick={() => go('resume')}>{t('resume')}</button>}
          {here && phase !== 'finished' && <Confirm title="stopTitle" text="stopText" yes="stop" no="keepRunning" trigger="stop" onYes={() => void go('stop')} />}
        </div>}
      </div>
      {error && <Problem error={error} />}
      {phase === 'paused' && <p>{limit ? t('pausedLimit') : !state.reason || state.reason === 'paused by you' ? t('pausedByYou') : <><strong>{say(state.reason)}.</strong> {t('pausedService')}</>} {state.until && !recording && t('pausedUntil', { time: new Date(state.until).toLocaleTimeString(locale(), { timeStyle: 'short' }) })}</p>}
      {phase === 'interrupted' && <p>{t('interruptedText')}</p>}
      {!recording && view.control === 'terminal' && <p>{t('terminalOnly')} <Copy text={`octtum resume ${state.id}`} /></p>}
    </header>
  )
}
