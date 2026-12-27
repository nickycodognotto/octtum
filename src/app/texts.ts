/** Texts of the windows, menus and notifications of the system, as [English, Portuguese]. */
const TEXT = {
  file: ['File', 'Arquivo'],
  openFolder: ['Open a folder…', 'Abrir uma pasta…'],
  projects: ['Projects', 'Projetos'],
  settings: ['Settings…', 'Ajustes…'],
  edit: ['Edit', 'Editar'],
  view: ['View', 'Visualizar'],
  window: ['Window', 'Janela'],
  leaveTitle: ['Agents are still working', 'Os agentes ainda estão trabalhando'],
  leaveText: [
    'If they keep working, Octtum stays open without the window and tells you when they finish. If you quit, they stop now and you can continue the run later.',
    'Se continuarem, o Octtum fica aberto sem a janela e avisa quando terminarem. Se você sair, eles param agora e dá para continuar a execução depois.',
  ],
  keepWorking: ['Keep working', 'Continuar trabalhando'],
  pauseAndQuit: ['Pause and quit', 'Pausar e sair'],
  cancel: ['Cancel', 'Cancelar'],
  needsYou: ['A task needs you', 'Uma tarefa precisa de você'],
  finished: ['The run finished', 'A execução terminou'],
  finishedText: ['{done} of {total} tasks passed.', '{done} de {total} tarefas passaram.'],
  measured: ['The comparison is ready.', 'A comparação está pronta.'],
  cannotOpen: ['This folder could not be opened', 'Não foi possível abrir esta pasta'],
  busy: ['A run is in progress. Stop it before opening another project.', 'Há uma execução em andamento. Pare-a antes de abrir outro projeto.'],
} satisfies Record<string, [string, string]>

export const texts = (lang: 'en' | 'pt') => (key: keyof typeof TEXT, values: Record<string, string | number> = {}) =>
  TEXT[key][lang === 'pt' ? 1 : 0].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''))
