import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { KNOWN, modelsAt, type Connection } from '../core/services.ts'
import { UserError } from '../server/session.ts'

/** The encrypted storage of the system. */
export type Vault = { safe: () => boolean; lock: (text: string) => Buffer; unlock: (data: Buffer) => string }
export type ConnectionInfo = { id: string; name: string; address?: string; needsKey: boolean; own: boolean; state: 'off' | 'saved' | 'until-closed' }
export type ConnectionsInfo = { canSave: boolean; list: ConnectionInfo[] }
type Stored = { secret?: string; address?: string; name?: string }

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** The person's connections. Keys only touch the disk encrypted by the system; without that they last until the app closes. */
export class Connections {
  private file: string
  private vault: Vault
  private stored: Record<string, Stored> = {}
  private open: Record<string, Connection> = {}

  constructor(file: string, vault: Vault) {
    this.file = file
    this.vault = vault
    try {
      if (existsSync(file)) this.stored = JSON.parse(readFileSync(file, 'utf8'))
    } catch { /* damaged: the keys have to be given again */ }
  }

  /** What the engines use. Keys are only decrypted when something needs them. */
  read = (): Record<string, Connection> => {
    for (const [id, { secret, address, name }] of Object.entries(this.stored)) {
      if (this.open[id]) continue
      try { this.open[id] = { address, name, key: secret ? this.vault.unlock(Buffer.from(secret, 'base64')) : undefined } } catch { /* another account or computer locked it */ }
    }
    return this.open
  }

  info(): ConnectionsInfo {
    const now = this.read()
    const one = (id: string): ConnectionInfo => ({
      id, name: now[id]?.name ?? KNOWN[id]?.name ?? id, address: now[id]?.address ?? KNOWN[id]?.address, needsKey: Boolean(KNOWN[id]?.env), own: !KNOWN[id],
      state: !now[id] ? 'off' : this.stored[id] ? 'saved' : 'until-closed',
    })
    return { canSave: this.vault.safe(), list: [...Object.keys(KNOWN), ...Object.keys(now).filter((id) => !KNOWN[id])].map(one) }
  }

  /** Saves a connection only after the service accepted it. */
  async save(input: { id?: unknown; name?: unknown; key?: unknown; address?: unknown }) {
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
    const own = !input.id
    const name = text(input.name)
    const id = own ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : text(input.id)
    if (!NAME.test(id) || (own && (KNOWN[id] || this.read()[id]))) throw new UserError('Choose another name for this service.')
    const known = KNOWN[id]
    const old = this.read()[id]
    if (!own && !known && !old) throw new UserError(`Unknown AI service: ${id}`)
    const address = known?.env ? undefined : text(input.address) || old?.address || known?.address
    if (!known?.env) checkAddress(address)
    // An old key is never sent to a new address.
    const key = text(input.key) || (old && old.address === address ? old.key : undefined)
    if (/\s/.test(key ?? '')) throw new UserError('A key has no spaces. Copy it again.')
    if (known?.env && !key) throw new UserError('Paste the key first.')
    const next: Connection = { key, address, name: known ? undefined : name || old?.name }
    await modelsAt(id, { ...next, name: next.name ?? known?.name ?? id }).catch(asUserError)
    this.open[id] = next
    if (!key || this.vault.safe()) this.stored[id] = { address, name: next.name, secret: key ? this.vault.lock(key).toString('base64') : undefined }
    else delete this.stored[id]
    this.write()
  }

  remove(id: string) {
    delete this.open[id]
    delete this.stored[id]
    this.write()
  }

  private write() {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.stored, null, 2), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
}

export const asUserError = (error: Error): never => { throw new UserError(error.message) }

/** A key must not cross the network in the open. Only this computer may use plain http. */
function checkAddress(address = '') {
  let url: URL
  try { url = new URL(address) } catch { throw new UserError('Write the whole address, such as https://example.com/v1') }
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && here)) throw new UserError('Use an address that starts with https. Only this computer can use http.')
}
