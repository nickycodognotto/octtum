import { useState, type FormEvent } from 'react'
import type { ConnectionInfo, ConnectionsInfo } from '../app/connections.ts'
import { api } from './api.ts'
import { t } from './i18n.ts'
import { Confirm, Problem, State, useAction, useLoad } from './parts.tsx'

const path = '/api/app/connections'

/** Which AI services can be used. A key goes in and never comes back to this screen. */
export function Connections() {
  const { value, error, reload } = useLoad(() => api<ConnectionsInfo>(path), 'connections')
  const [editing, setEditing] = useState<string>()
  if (error) return <Problem error={error} retry={reload} />
  if (!value) return <p role="status">{t('loading')}</p>
  const done = () => { setEditing(undefined); reload() }
  return (
    <section>
      <h2>{t('connections')}</h2>
      <p>{t('connectionsText')}</p>
      {!value.canSave && <p className="notice warn">{t('cannotSaveKeys')}</p>}
      <ul className="connections">{value.list.map((c) => <Row key={c.id} item={c} editing={editing === c.id} edit={(on) => setEditing(on ? c.id : undefined)} done={done} />)}</ul>
      {editing === '' ? <Form done={done} cancel={() => setEditing(undefined)} /> : <button type="button" onClick={() => setEditing('')}>{t('addService')}</button>}
      <p className="help">{t('keyAdvice')}</p>
    </section>
  )
}

function Row({ item, editing, edit, done }: { item: ConnectionInfo; editing: boolean; edit: (on: boolean) => void; done: () => void }) {
  const [found, setFound] = useState<number>()
  const work = useAction()
  const on = item.state !== 'off'
  const check = () => work.run(async () => { setFound(undefined); setFound((await api<string[]>('/api/models', { service: item.id })).length) })
  return (
    <li>
      <div className="row between">
        <div>
          <strong>{item.name}</strong>
          <State look={on ? { label: item.state === 'saved' ? 'connectedState' : 'untilClosed', tone: 'good', icon: 'check' } : { label: 'notConnected', tone: 'idle', icon: 'dash' }} />
          {item.address && <div className="dim"><code>{item.address}</code></div>}
        </div>
        {!editing && <div className="row">
          {on && <button type="button" disabled={work.busy} onClick={check} aria-label={`${t('test')}: ${item.name}`}>{t(work.busy ? 'testing' : 'test')}</button>}
          <button type="button" onClick={() => edit(true)} aria-label={`${t(on ? 'change' : 'connect')}: ${item.name}`}>{t(on ? 'change' : 'connect')}</button>
          {on && <Confirm title="removeTitle" text="removeText" yes="remove" no="keep" trigger="remove" onYes={() => void work.run(async () => { await api(`${path}/remove`, { id: item.id }); done() })} />}
        </div>}
      </div>
      {editing && <Form item={item} done={done} cancel={() => edit(false)} />}
      <div aria-live="polite">{found !== undefined && !work.busy && <p className="dim">{t('testOk', { n: found })}</p>}</div>
      {work.error && <Problem error={work.error} />}
    </li>
  )
}

function Form({ item, done, cancel }: { item?: ConnectionInfo; done: () => void; cancel: () => void }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState(item?.address ?? '')
  const [key, setKey] = useState('')
  const save = useAction()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save.run(async () => {
      await api(`${path}/save`, { id: item?.id, name, address, key })
      setKey('')
      done()
    })
  }
  return (
    <form onSubmit={submit}>
      <div className="fields">
        {!item && <label>{t('serviceName')}<input type="text" required autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>}
        {!item?.needsKey && <label>{t('address')}<input type="url" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://example.com/v1" spellCheck={false} /><span className="help">{t('addressHelp')}</span></label>}
        <label>{t(item?.needsKey ? 'key' : 'keyOptional')}<input type="password" required={item?.needsKey} autoFocus={Boolean(item)} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} /><span className="help">{t('keyHelp')}</span></label>
      </div>
      {save.error && <Problem error={save.error} />}
      <div className="row"><button type="submit" className="primary" disabled={save.busy}>{t(save.busy ? 'testing' : 'testAndSave')}</button><button type="button" onClick={cancel}>{t('cancelEdit')}</button></div>
    </form>
  )
}
