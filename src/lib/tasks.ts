import type { Note, Notebook, Subject, Task, TaskRecurrence, TaskStatus, TaskStatusDef } from '../types'
import { CALENDAR_NOTEBOOK_ID, dateKeyFromMs, toDateKey } from './calendar'

export const TASK_REF_TAG = 'task-ref'

// Projeto de uma task = caderno. O "Quick Notes" é um caderno singleton de id
// fixo (mesmo princípio do Calendar) que recebe as notas e tasks sem caderno.
// O id `inbox` vem do nome antigo e foi mantido.
export const INBOX_NOTEBOOK_ID = 'inbox'
export const QUICK_NOTES_NAME = 'Quick Notes'

// Subject "Tasks" de um caderno-projeto: id derivado do caderno, então criar
// é idempotente (UPSERT por id) e identificá-lo não depende do nome.
export const TASKS_SUBJECT_NAME = 'Tasks'

export function tasksSubjectId(notebookId: string): string {
  return `tasks-${notebookId}`
}

export function isTasksSubject(subject: Subject): boolean {
  return subject.id === tasksSubjectId(subject.notebookId)
}

// Documento-resumo das tasks de um caderno na pasta de notas do RAG: não é
// uma nota real, só um id de documento (`note:tasks-<notebookId>`).
export function tasksSummaryNoteId(notebookId: string): string {
  return `tasks-${notebookId}`
}

// Status built-in: ids fixos, sempre presentes no registro `task_statuses`.
// Só cor e WIP são editáveis; não são renomeáveis nem excluíveis.
export const BUILTIN_STATUS_IDS = ['todo', 'doing', 'done', 'dropped'] as const

// Rótulo/cor de seed e fallback quando o registro ainda não carregou.
export const BUILTIN_STATUS_DEFS: TaskStatusDef[] = [
  { id: 'todo', name: 'To do', color: null, sortOrder: 0, wipLimit: null, builtin: true },
  { id: 'doing', name: 'Doing', color: null, sortOrder: 1, wipLimit: null, builtin: true },
  { id: 'done', name: 'Done', color: null, sortOrder: 2, wipLimit: null, builtin: true },
  { id: 'dropped', name: 'Dropped', color: null, sortOrder: 3, wipLimit: null, builtin: true },
]

export function isBuiltinStatus(id: TaskStatus): boolean {
  return (BUILTIN_STATUS_IDS as readonly string[]).includes(id)
}

// Helpers únicos de semântica de status. Status custom é sempre "aberto".
export function isDone(t: Task): boolean {
  return t.status === 'done'
}

export function isDropped(t: Task): boolean {
  return t.status === 'dropped'
}

export function isOpen(t: Task): boolean {
  return !isDone(t) && !isDropped(t)
}

// Em andamento: só o status `doing`. Status custom (ex.: Waiting) contam como
// abertos, não como andamento: ficam fora de "In progress" e do chip Doing.
export function isInProgress(t: Task): boolean {
  return isOpen(t) && t.status === 'doing'
}

// Aberta e já fora de To do (Doing, Waiting e os status custom): o que está
// aberto e parado. A agenda da IA e o bloco "this week" das notas mostram
// essas mesmo sem data.
export function isStarted(t: Task): boolean {
  return isOpen(t) && t.status !== 'todo'
}

// Nome do status; id desconhecido (excluído em outra janela) usa o próprio id.
export function statusName(id: TaskStatus, statuses: TaskStatusDef[]): string {
  return statuses.find((s) => s.id === id)?.name ?? id
}

// Paleta fixa de cores (status e projetos): valores gravados no banco.
export const TASK_COLOR_PALETTE = [
  '#9a9aae',
  '#5b9cf0',
  '#5cc185',
  '#f26b55',
  '#ef9f27',
  '#e6c449',
  '#7b6ed4',
  '#5dcaa5',
]

// Cor do status: a do registro, senão o token built-in, senão neutra.
export function statusColor(id: TaskStatus, statuses: TaskStatusDef[]): string {
  const color = statuses.find((s) => s.id === id)?.color
  if (color) return color
  return isBuiltinStatus(id) ? `var(--status-${id})` : 'var(--text-muted)'
}

// Próximo status no ciclo do atalho `s`: abertos na ordem do registro, o
// último abre em `done`; `done`/`dropped` voltam a `todo`.
export function nextStatus(id: TaskStatus, statuses: TaskStatusDef[]): TaskStatus {
  if (id === 'done' || id === 'dropped') return 'todo'
  const open = openStatuses(statuses)
  const i = open.findIndex((s) => s.id === id)
  return i >= 0 && i < open.length - 1 ? open[i + 1].id : 'done'
}

// Done e Dropped: terminais, sempre depois dos abertos.
export function isTerminalStatus(id: TaskStatus): boolean {
  return id === 'done' || id === 'dropped'
}

// Status abertos (todo, doing, custom) na ordem do registro.
export function openStatuses(statuses: TaskStatusDef[]): TaskStatusDef[] {
  return statuses.filter((s) => !isTerminalStatus(s.id))
}

// Nota-corpo de task: fica no subject "Tasks" do próprio caderno.
export function isTaskBodyNote(note: Note): boolean {
  return !!note.notebookId && note.subjectId === tasksSubjectId(note.notebookId)
}

// Escolha de projeto nos seletores: caderno existente ou nome de um caderno
// novo, criado na hora ao confirmar.
export type ProjectChoice = { notebookId: string } | { newName: string }

export type TaskPatch = Partial<
  Pick<
    Task,
    | 'title'
    | 'status'
    | 'notebookId'
    | 'noteId'
    | 'dueDate'
    | 'scheduledDate'
    | 'parentNoteId'
    | 'sourceNoteId'
    | 'important'
    | 'recurrence'
    | 'recurrenceNextId'
    | 'plannedDay'
    | 'metadata'
    | 'rescheduleCount'
    | 'completedAt'
    | 'doingSince'
  >
>

// Regras de negócio de uma edição de task:
// - reschedule_count conta quando o deadline vai para depois de um deadline
//   existente, ou quando o do date existente é adiado (rollover); definir o
//   primeiro valor, antecipar o deadline ou o do date e limpar o do date não
//   contam (no máximo +1 por edição);
// - limpar o deadline zera o reschedule_count (recomeço, ex.: data errada);
// - completed_at é gravado ao entrar em `done` e limpo ao sair dele;
// - doing_since é gravado ao entrar em `doing` e limpo ao sair dele.
// rescheduleCount, completedAt e doingSince explícitos no patch (Undo)
// prevalecem sobre essas regras: restauram o estado anterior.
export function applyTaskPatch(prev: Task, patch: TaskPatch, now: number): Task {
  const next: Task = { ...prev, ...patch, updatedAt: now }
  if (patch.dueDate === null && prev.dueDate !== null) {
    next.rescheduleCount = 0
  } else if (
    (patch.dueDate !== undefined &&
      patch.dueDate !== null &&
      prev.dueDate !== null &&
      patch.dueDate > prev.dueDate) ||
    (patch.scheduledDate !== undefined &&
      patch.scheduledDate !== null &&
      prev.scheduledDate !== null &&
      patch.scheduledDate > prev.scheduledDate)
  ) {
    next.rescheduleCount = prev.rescheduleCount + 1
  }
  if (patch.status !== undefined && patch.status !== prev.status) {
    if (patch.status === 'done') next.completedAt = now
    else if (prev.status === 'done') next.completedAt = null
    if (patch.status === 'doing') next.doingSince = now
    else if (prev.status === 'doing') next.doingSince = null
  }
  if (patch.rescheduleCount !== undefined) next.rescheduleCount = patch.rescheduleCount
  if (patch.completedAt !== undefined) next.completedAt = patch.completedAt
  if (patch.doingSince !== undefined) next.doingSince = patch.doingSince
  return next
}

// Campos que o Undo das visões de Tasks restaura. O projeto fica de fora:
// mover leva a nota-corpo junto e é desfeito movendo de volta.
const UNDO_FIELDS = [
  'status',
  'scheduledDate',
  'dueDate',
  'plannedDay',
  'parentNoteId',
  'important',
  'recurrenceNextId',
  'rescheduleCount',
  'completedAt',
  'doingSince',
] as const

// Patch que devolve `current` ao estado de `before`; null = nada mudou.
export function undoPatch(before: Task, current: Task): TaskPatch | null {
  const patch: TaskPatch = {}
  for (const key of UNDO_FIELDS) {
    if (before[key] !== current[key]) (patch as Record<string, unknown>)[key] = before[key]
  }
  // Data restaurada leva o total de adiamentos junto: sem isso, desfazer uma
  // antecipação (que não contou) pareceria um adiamento e somaria 1.
  if ((patch.dueDate !== undefined || patch.scheduledDate !== undefined) && patch.rescheduleCount === undefined) {
    patch.rescheduleCount = before.rescheduleCount
  }
  return Object.keys(patch).length > 0 ? patch : null
}

// Reagendar para `date` uma task aberta cujo deadline já passou: a visão
// pergunta se o deadline vai junto ("Move deadline too" / "Keep deadline").
export function deadlinePassedFor(t: Task, date: string | null, todayKey: string): boolean {
  return isOpen(t) && date !== null && date >= todayKey && t.dueDate !== null && t.dueDate < todayKey
}

// Patch de um reagendamento (arrasto no Week, snooze, `t`, `z`, lote, Review):
// grava o do date e tira a task do My Day de hoje quando ela vai para outro dia
// (senão ela continuaria em Today). `moveDeadline` leva o deadline para a mesma
// data. null = nada muda.
export function reschedulePatch(
  t: Task,
  date: string | null,
  todayKey: string,
  moveDeadline = false
): TaskPatch | null {
  const patch: TaskPatch = {}
  if (t.scheduledDate !== date) patch.scheduledDate = date
  if (t.plannedDay === todayKey && date !== todayKey) patch.plannedDay = null
  if (moveDeadline && date !== null && t.dueDate !== null && t.dueDate !== date) patch.dueDate = date
  return Object.keys(patch).length > 0 ? patch : null
}

// Confirmação de exclusão: a task leva a nota-corpo junto e não há desfazer.
export function deleteTasksMessage(tasks: Task[]): string {
  if (tasks.length === 1) return `Delete task "${tasks[0].title}" and its note? This can't be undone.`
  return `Delete ${tasks.length} tasks and their notes? This can't be undone.`
}

// Nota TODOS como as visões de Tasks a conhecem (título e caderno).
export interface TodosInfo {
  id: string
  title: string
  notebookId: string | null
  // Arquivada: fora do seletor de TODOS e do `>Nome`; o vínculo das tasks continua.
  archived: boolean
}

// Título da TODOS da task; pai inexistente (apagado por outra janela) = sem TODOS.
export function todosTitleOf(t: Task, todosById: Map<string, TodosInfo>): string | null {
  if (!t.parentNoteId) return null
  const info = todosById.get(t.parentNoteId)
  return info ? info.title.trim() || 'Untitled' : null
}

// Task pai de uma subtask: a task cuja nota-corpo é a origem (`sourceNoteId`)
// desta. Origem em nota comum, sem origem ou a própria nota-corpo = null.
export function parentTaskOf(t: Task, taskByNoteId: Map<string, Task>): Task | null {
  if (!t.sourceNoteId) return null
  const parent = taskByNoteId.get(t.sourceNoteId)
  return parent && parent.id !== t.id ? parent : null
}

export function taskTitleLabel(t: Task): string {
  return t.title.trim() || 'Untitled'
}

// Texto da busca: título ou título da TODOS, sem diferenciar maiúsculas/acentos.
export function matchesSearch(t: Task, search: string, todosById: Map<string, TodosInfo>): boolean {
  const q = normalizeName(search.trim())
  if (!q) return true
  return normalizeName(t.title).includes(q) || normalizeName(todosTitleOf(t, todosById) ?? '').includes(q)
}

// Tasks que as visões mostram: projeto filtrado (null = todos) + busca.
export function filterTasksForView(
  tasks: Task[],
  notebookId: string | null,
  search: string,
  todosById: Map<string, TodosInfo>
): Task[] {
  if (notebookId === null && !search.trim()) return tasks
  return tasks.filter(
    (t) => (notebookId === null || t.notebookId === notebookId) && matchesSearch(t, search, todosById)
  )
}

export type SnoozeKind = '1d' | '1w' | 'nextMonday'

export const SNOOZE_OPTIONS: Array<{ kind: SnoozeKind; label: string }> = [
  { kind: '1d', label: '1 day' },
  { kind: '1w', label: '1 week' },
  { kind: 'nextMonday', label: 'Next Monday' },
]

// Nova data de planejamento de um snooze: parte da do date atual (ou de hoje,
// se vazia ou no passado) e avança 1 dia / 1 semana / até a próxima segunda.
export function snoozeDate(t: Task, kind: SnoozeKind, todayKey: string): string {
  const current = t.scheduledDate ?? todayKey
  const base = current > todayKey ? current : todayKey
  if (kind === '1d') return addDaysKey(base, 1)
  if (kind === '1w') return addDaysKey(base, 7)
  // Semana começa na segunda: a próxima segunda é sempre início + 7.
  return addDaysKey(startOfWeekKey(base), 7)
}

// "3d" / "5h" / "<1h" a partir de uma duração em ms.
export function formatElapsed(ms: number): string {
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return '<1h'
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

// Data de planejamento: base única de agrupamento e contagem das tasks.
export function planDate(t: Task): string | null {
  return t.scheduledDate ?? t.dueDate
}

export type OverdueKind = 'deadline' | 'plan'

// Sinal de atraso (cor) de uma task aberta: 'deadline' = prazo de entrega
// estourado (vermelho), mesmo se já replanejada; 'plan' = do date passou mas o
// deadline não (amarelo).
export function overdueKind(t: Task, todayKey: string): OverdueKind | null {
  if (!isOpen(t)) return null
  if (t.dueDate !== null && t.dueDate < todayKey) return 'deadline'
  if (t.scheduledDate !== null && t.scheduledDate < todayKey) return 'plan'
  return null
}

// Do date depois do deadline: permitido, só sinalizado.
export function scheduledAfterDeadline(t: Task): boolean {
  return t.scheduledDate !== null && t.dueDate !== null && t.scheduledDate > t.dueDate
}

// Atrasada e sem plano novo (grupo e coluna Overdue). Com o deadline estourado
// e um do date de hoje em diante, a task já foi replanejada: sai de Overdue e
// vai para o dia do plano, com o deadline em vermelho (overdueKind).
export function isOverdue(t: Task, todayKey: string): boolean {
  const kind = overdueKind(t, todayKey)
  if (kind !== 'deadline') return kind !== null
  return t.scheduledDate === null || t.scheduledDate < todayKey
}

// Período que a task ocupa no Calendar. Vencidas não têm período (aparecem
// no bloco Overdue); concluídas/descartadas também não.
export function taskSpan(
  t: Task,
  todayKey: string
): { start: string; end: string } | null {
  if (!isOpen(t) || isOverdue(t, todayKey)) return null
  const { scheduledDate: sched, dueDate: due } = t
  if (sched === null && due === null) return { start: todayKey, end: todayKey }
  if (sched === null && due !== null) {
    const created = dateKeyFromMs(t.createdAt)
    if (due < created) return { start: due, end: due }
    return { start: created, end: due }
  }
  if (sched !== null && (due === null || sched > due)) return { start: sched, end: sched }
  return { start: sched!, end: due! }
}

function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDaysKey(key: string, n: number): string {
  const d = parseKey(key)
  d.setDate(d.getDate() + n)
  return toDateKey(d.getFullYear(), d.getMonth(), d.getDate())
}

// Segunda-feira da semana de `key` (nas Tasks a semana vai de segunda a domingo).
export function startOfWeekKey(key: string): string {
  return addDaysKey(key, -((parseKey(key).getDay() + 6) % 7))
}

// As 7 chaves de dia da semana que começa em `startKey`.
export function weekDayKeys(startKey: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysKey(startKey, i))
}

// Domingo da semana corrente.
export function endOfWeekKey(todayKey: string): string {
  return addDaysKey(startOfWeekKey(todayKey), 6)
}

// ─── Visões em grade (Week, Month, Deadlines) ───────────────────────────────

// Horizonte comum do Month e do Deadlines: semanas a partir da atual.
export const TASK_WINDOW_WEEKS = 5

// Chaves de célula/drop que não são dia (as mesmas do Week).
export const PLAN_OVERDUE = 'overdue'
export const PLAN_NODATE = 'nodate'

// Célula do plano de uma task aberta: My Day de hoje → hoje; atrasada sem
// plano novo → overdue; senão o dia do plano (do date, senão deadline) ou nodate.
export function planCellOf(t: Task, todayKey: string): string {
  if (t.plannedDay === todayKey) return todayKey
  if (isOverdue(t, todayKey)) return PLAN_OVERDUE
  return planDate(t) ?? PLAN_NODATE
}

// Ordem dentro da célula: important primeiro, depois `doing`, depois a ordem manual.
export function byBoardOrder(a: Task, b: Task): number {
  if (a.important !== b.important) return a.important ? -1 : 1
  const ai = isInProgress(a)
  const bi = isInProgress(b)
  if (ai !== bi) return ai ? -1 : 1
  return a.sortOrder - b.sortOrder
}

// Deadlines das tasks abertas por dia (marcador "N due" do dia).
export function openDeadlinesByDay(tasks: Task[]): Map<string, Task[]> {
  const map = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!isOpen(t) || t.dueDate === null) continue
    map.set(t.dueDate, [...(map.get(t.dueDate) ?? []), t])
  }
  return map
}

// `weeks` semanas seguidas (seg–dom) a partir da semana de `startKey`.
export function weekWindow(startKey: string, weeks: number): string[][] {
  const first = startOfWeekKey(startKey)
  return Array.from({ length: weeks }, (_, i) => weekDayKeys(addDaysKey(first, i * 7)))
}

// Faixas do Deadlines que não são uma semana (a semana é a chave da segunda).
export const BAND_MISSED = 'missed'
export const BAND_LATER = 'later'
export const BAND_NONE = 'none'

// Faixa do deadline de uma task: sem deadline → none; antes de hoje → missed
// (mesmo com do date novo, por isso não usa isOverdue); depois da janela →
// later; senão a segunda da semana do deadline.
export function deadlineBand(t: Task, todayKey: string, weeks = TASK_WINDOW_WEEKS): string {
  if (t.dueDate === null) return BAND_NONE
  if (t.dueDate < todayKey) return BAND_MISSED
  if (t.dueDate > addDaysKey(startOfWeekKey(todayKey), weeks * 7 - 1)) return BAND_LATER
  return startOfWeekKey(t.dueDate)
}

// Novo deadline ao soltar a task numa semana: o mesmo dia da semana do deadline
// atual (sem deadline, o último dia de trabalho); nunca antes de hoje (se o dia
// já passou, o último dia de trabalho da semana; se esse também, hoje).
// `workDays` como no Settings (Date.getDay(), 0 = domingo).
export function deadlineDropDate(t: Task, weekStart: string, todayKey: string, workDays: number[]): string {
  const lastWorkOffset = workDays.length > 0 ? Math.max(...workDays.map((d) => (d + 6) % 7)) : 4
  const lastWorkDay = addDaysKey(weekStart, lastWorkOffset)
  let date =
    t.dueDate !== null ? addDaysKey(weekStart, (parseKey(t.dueDate).getDay() + 6) % 7) : lastWorkDay
  if (date < todayKey) date = lastWorkDay
  if (date < todayKey) date = todayKey
  return date
}

// Dia do deadline como as visões em grade mostram: "Fri 27" dentro da janela
// de `weeks` semanas e "Apr 30" fora dela.
export function formatDeadlineDay(key: string, todayKey: string, weeks = TASK_WINDOW_WEEKS): string {
  const first = startOfWeekKey(todayKey)
  if (key >= first && key <= addDaysKey(first, weeks * 7 - 1)) {
    const d = parseKey(key)
    return `${WEEKDAY_SHORT[d.getDay()]} ${d.getDate()}`
  }
  return formatDueShort(key)
}

// Relação do deadline de uma task com um dia da grade (o Target da linha
// compacta): é o dia, ficou depois dele, ou o deadline já estourou.
export type DeadlineMark = { kind: 'due' } | { kind: 'missed' } | { kind: 'after'; days: number }

export function deadlineMarkOn(t: Task, dayKey: string, todayKey: string): DeadlineMark | null {
  if (t.dueDate === null) return null
  if (t.dueDate < todayKey) return { kind: 'missed' }
  if (t.dueDate === dayKey) return { kind: 'due' }
  if (dayKey > t.dueDate) return { kind: 'after', days: daysBetween(t.dueDate, dayKey) }
  return null
}

// Linhas de um dia do Month: `capacity` é quantas linhas de task cabem e
// `overflows[i]` diz se o título i não cabe numa linha. Faltando lugar, o
// último vira "+N more"; sobrando, os títulos longos ganham a 2ª linha de
// cima para baixo.
export function fitDayRows(
  capacity: number,
  overflows: boolean[]
): { shown: number; more: number; wrap: boolean[] } {
  const cap = Math.max(1, capacity)
  const n = overflows.length
  if (n > cap) {
    const shown = cap - 1
    return { shown, more: n - shown, wrap: overflows.map(() => false) }
  }
  let spare = cap - n
  const wrap = overflows.map((over) => {
    if (!over || spare === 0) return false
    spare--
    return true
  })
  return { shown: n, more: 0, wrap }
}

// Patch do "Move deadline too" da barra de Undo: leva o deadline para `date`
// e deixa o total de adiamentos como o do reagendamento junto do deadline, já
// que o par arrasto + Move deadline too conta como um reagendamento só, igual
// ao diálogo.
export function deadlineAlongPatch(before: Task, date: string, todayKey: string): TaskPatch {
  const after = applyTaskPatch(before, reschedulePatch(before, date, todayKey, true) ?? {}, 0)
  return { dueDate: date, rescheduleCount: after.rescheduleCount }
}

export interface TaskGroups {
  inProgress: Task[]
  overdue: Task[]
  slipped: Task[]
  today: Task[]
  thisWeek: Task[]
  later: Task[]
  noDate: Task[]
  done: Task[]
}

// Grupo da task na lista por data; os chips Overdue e Today contam o mesmo
// que os grupos. A marcada no My Day de hoje vai para Today, mesmo atrasada:
// foi escolha do usuário. Overdue = deadline estourado (vermelho); Slipped =
// só o do date passou (amarelo).
export function taskBucket(t: Task, todayKey: string): keyof TaskGroups {
  if (!isOpen(t)) return 'done'
  const plannedToday = t.plannedDay === todayKey
  if (!plannedToday && isOverdue(t, todayKey)) {
    return overdueKind(t, todayKey) === 'deadline' ? 'overdue' : 'slipped'
  }
  if (isInProgress(t)) return 'inProgress'
  const plan = plannedToday ? todayKey : planDate(t)
  if (plan === null) return 'noDate'
  if (plan === todayKey) return 'today'
  if (plan <= endOfWeekKey(todayKey)) return 'thisWeek'
  return 'later'
}

// Done mais recente primeiro (sem corte: a janela de 14 dias é de groupTasksBy).
export function groupTasks(tasks: Task[], todayKey: string): TaskGroups {
  const groups: TaskGroups = {
    inProgress: [],
    overdue: [],
    slipped: [],
    today: [],
    thisWeek: [],
    later: [],
    noDate: [],
    done: [],
  }
  for (const t of tasks) groups[taskBucket(t, todayKey)].push(t)
  for (const key of Object.keys(groups) as Array<keyof TaskGroups>) {
    groups[key].sort(key === 'done' ? byCompletedDesc : compareTasks)
  }
  return groups
}

// Janela do grupo Done: os últimos 14 dias, hoje incluído.
const DONE_WINDOW_DAYS = 14

// Concluídas/descartadas dentro da janela (`recent`) e as mais antigas, que a
// lista mostra só em "Show older (N)". Mais recentes primeiro.
export function splitDoneWindow(tasks: Task[], todayKey: string): { recent: Task[]; older: Task[] } {
  const from = addDaysKey(todayKey, -(DONE_WINDOW_DAYS - 1))
  const recent: Task[] = []
  const older: Task[] = []
  for (const t of [...tasks].sort(byCompletedDesc)) {
    ;(dateKeyFromMs(t.completedAt ?? t.updatedAt) >= from ? recent : older).push(t)
  }
  return { recent, older }
}

// Ordem dentro de um grupo/coluna: important primeiro, depois a data de
// planejamento.
export function compareTasks(a: Task, b: Task): number {
  if (a.important !== b.important) return a.important ? -1 : 1
  return byPlanDate(a, b)
}

// Data de planejamento asc (sem data por último), depois a ordem manual.
function byPlanDate(a: Task, b: Task): number {
  const pa = planDate(a)
  const pb = planDate(b)
  if (pa !== pb) {
    if (pa === null) return 1
    if (pb === null) return -1
    return pa.localeCompare(pb)
  }
  return a.sortOrder - b.sortOrder
}

function byCompletedDesc(a: Task, b: Task): number {
  return (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt)
}

// Filtros da faixa de resumo da TasksView.
export type TaskSummaryKey = 'overdue' | 'today' | 'week' | 'doing' | 'doneWeek'

export const TASK_SUMMARY_KEYS: TaskSummaryKey[] = ['overdue', 'today', 'week', 'doing', 'doneWeek']

export interface TaskSummary {
  overdue: number
  // Algum atraso é de deadline (chip vermelho); senão o chip fica amarelo.
  overdueHasDeadline: boolean
  today: number
  week: number
  doing: number
  doneThisWeek: number
  // Denominador da barra da semana: concluídas na semana + abertas planejadas
  // nesta semana (sem as atrasadas de semanas anteriores) ou no My Day de hoje.
  weekTotal: number
}

export function summaryMatches(key: TaskSummaryKey, t: Task, todayKey: string): boolean {
  const plan = planDate(t)
  switch (key) {
    case 'overdue': {
      // Os grupos Overdue e Slipped da lista.
      const bucket = taskBucket(t, todayKey)
      return bucket === 'overdue' || bucket === 'slipped'
    }
    case 'today':
      // O grupo Today da lista (inclui o My Day de hoje).
      return taskBucket(t, todayKey) === 'today'
    case 'week':
      // Marcadas no My Day (sol) também contam na semana, como no Today.
      return (
        isOpen(t) &&
        (t.plannedDay === todayKey ||
          (!isOverdue(t, todayKey) &&
            plan !== null &&
            plan >= todayKey &&
            plan <= endOfWeekKey(todayKey)))
      )
    case 'doing':
      return isInProgress(t)
    case 'doneWeek':
      return (
        isDone(t) &&
        t.completedAt !== null &&
        dateKeyFromMs(t.completedAt) >= startOfWeekKey(todayKey) &&
        dateKeyFromMs(t.completedAt) <= endOfWeekKey(todayKey)
      )
  }
}

export function computeTaskSummary(tasks: Task[], todayKey: string): TaskSummary {
  const weekStart = startOfWeekKey(todayKey)
  const weekEnd = endOfWeekKey(todayKey)
  const summary: TaskSummary = {
    overdue: 0,
    overdueHasDeadline: false,
    today: 0,
    week: 0,
    doing: 0,
    doneThisWeek: 0,
    weekTotal: 0,
  }
  for (const t of tasks) {
    if (summaryMatches('overdue', t, todayKey)) summary.overdue++
    if (taskBucket(t, todayKey) === 'overdue') summary.overdueHasDeadline = true
    if (summaryMatches('today', t, todayKey)) summary.today++
    if (summaryMatches('week', t, todayKey)) summary.week++
    if (summaryMatches('doing', t, todayKey)) summary.doing++
    if (summaryMatches('doneWeek', t, todayKey)) summary.doneThisWeek++
    const plan = planDate(t)
    if (isOpen(t) && ((plan !== null && plan >= weekStart && plan <= weekEnd) || t.plannedDay === todayKey)) {
      summary.weekTotal++
    }
  }
  summary.weekTotal += summary.doneThisWeek
  return summary
}

export function filterBySummary(tasks: Task[], key: TaskSummaryKey, todayKey: string): Task[] {
  return tasks
    .filter((t) => summaryMatches(key, t, todayKey))
    .sort(key === 'doneWeek' ? byCompletedDesc : compareTasks)
}

export interface NotebookTaskProgress {
  done: number
  total: number
  open: number
  overdue: number
}

// Progresso de tasks por caderno (total sem as descartadas). Só entram
// cadernos com alguma task aberta.
export function taskProgressByNotebook(
  tasks: Task[],
  todayKey: string
): Map<string, NotebookTaskProgress> {
  const all = new Map<string, NotebookTaskProgress>()
  for (const t of tasks) {
    if (isDropped(t)) continue
    let p = all.get(t.notebookId)
    if (!p) {
      p = { done: 0, total: 0, open: 0, overdue: 0 }
      all.set(t.notebookId, p)
    }
    p.total++
    if (isDone(t)) p.done++
    else p.open++
    // Inclui o deadline estourado já replanejado: o prazo continua vencido.
    if (overdueKind(t, todayKey) !== null) p.overdue++
  }
  for (const [id, p] of all) if (p.open === 0) all.delete(id)
  return all
}

const TASK_LINE_RE = /^\s*- \[[ xX]\] (.*)$/
const TASK_REF_ID_RE = /<task-ref data-id="([^"]+)"/
// Escape de pontuação ASCII do Markdown (`\[`, `\*`, `\-`...).
const MD_ESCAPE_RE = /\\([!-/:-@[-`{-~])/g

// Texto do item como o usuário o vê: o editor grava `<`/`>` como entidades e
// põe `\` antes da pontuação Markdown.
function itemPlainText(s: string): string {
  return s
    .replace(MD_ESCAPE_RE, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

// Inverso do itemPlainText: aplica o mesmo conjunto que MD_ESCAPE_RE desescapa,
// nesta ordem, para o texto voltar igual ao ser relido. Os 4 caracteres que
// viram entidades saem sem a barra (`\&` seria lido como `&` literal pelo
// markdown-it e o item apareceria com `&amp;`).
function escapeTaskItemText(s: string): string {
  return s
    .replace(/[!-/:-@[-`{-~]/g, (c) => ('&<>"'.includes(c) ? c : `\\${c}`)) // pontuação Markdown, menos & < > "
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Título de cada item de checklist vinculado a uma task no markdown da nota.
export function extractTaskRefTitles(
  markdown: string
): Array<{ id: string; title: string }> {
  const out: Array<{ id: string; title: string }> = []
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(TASK_LINE_RE)
    if (!m) continue
    const ref = m[1].match(TASK_REF_ID_RE)
    if (!ref) continue
    const title = itemPlainText(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    if (!title) continue
    out.push({ id: ref[1], title })
  }
  return out
}

// "Oct 14" a partir de uma chave `YYYY-MM-DD`.
export function formatDueShort(key: string): string {
  return parseKey(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// Data relativa para bater o olho: "Today", "Tomorrow", "Yesterday", "In 3 days"
// e "2 days ago" até 6 dias de distância; além disso, "Oct 14".
export function formatRelativeDay(key: string, todayKey: string): string {
  const diff = daysBetween(todayKey, key)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff <= 6) return `In ${diff} days`
  if (diff < -1 && diff >= -6) return `${-diff} days ago`
  return formatDueShort(key)
}

// "Wed, Oct 14, 2026": a data completa do tooltip.
export function formatDateLong(key: string): string {
  return parseKey(key).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

// ─── TODOS (nota entregável que agrupa tasks) ───────────────────────────────

// "sistema | ação" → prefixo "sistema" (a TODOS), título "ação". Divide no
// PRIMEIRO `|`; os dois lados precisam ficar não-vazios.
export function splitPipeTitle(title: string): { prefix: string; title: string } | null {
  const i = title.indexOf('|')
  if (i < 0) return null
  const prefix = title.slice(0, i).trim()
  const rest = title.slice(i + 1).trim()
  return prefix && rest ? { prefix, title: rest } : null
}

// Título vindo da nota de origem: remove o prefixo "<TODOS> | " (sem
// diferenciar maiúsculas/acentos) para não reintroduzi-lo no título.
export function stripPipePrefix(title: string, prefix: string | null): string {
  if (!prefix) return title
  const split = splitPipeTitle(title)
  if (!split || normalizeName(split.prefix) !== normalizeName(prefix.trim())) return title
  return split.title
}

// Nós inline sem texto (`<task-ref …></task-ref>`, nota linkada…): sobrevivem
// à reescrita do item; o texto entre eles é o título.
const EMPTY_INLINE_NODE_RE = /<([a-z][\w-]*)\b[^>]*>\s*<\/\1>/gi

// Título da task → texto do item: só as linhas cujo PRIMEIRO <task-ref> é a
// task mudam. O título é TODO o texto do item, antes e depois do <task-ref>
// (o mesmo critério do extractTaskRefTitles; digitar no fim do item escreve
// depois do nó). A reescrita põe o título antes e os nós depois — trocar só o
// trecho de antes duplicava o resto. Item que já mostra o título (mesmo texto
// visível, com ou sem o prefixo da TODOS) não é regravado: o escape daqui
// difere do serializer do editor, e regravar mudaria a formatação.
export function rewriteTaskRefItemTitle(
  markdown: string,
  taskId: string,
  title: string,
  todosTitle: string | null
): string {
  const compactTitle = title.replace(/\s+/g, ' ').trim()
  // Título vazio nunca apaga o item (a task pode estar sendo editada).
  if (!compactTitle) return markdown
  const lines = markdown.split('\n').map((raw) => {
    const eol = raw.endsWith('\r') ? '\r' : ''
    const line = eol ? raw.slice(0, -1) : raw
    const m = line.match(TASK_LINE_RE)
    if (!m) return raw
    const item = m[1]
    const ref = item.match(TASK_REF_ID_RE)
    if (!ref || ref[1] !== taskId) return raw
    const visible = itemPlainText(item.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    if (stripPipePrefix(visible, todosTitle) === compactTitle) return raw
    // Prefixo "<TODOS> | " no início do item: preserva o trecho cru até o
    // primeiro `|`.
    const firstTag = item.search(/<[a-z/]/i)
    const lead = firstTag < 0 ? item : item.slice(0, firstTag)
    let prefixRaw = ''
    if (todosTitle !== null) {
      const split = splitPipeTitle(itemPlainText(lead))
      if (split && normalizeName(split.prefix) === normalizeName(todosTitle.trim())) {
        prefixRaw = lead.slice(0, lead.indexOf('|') + 1) + ' '
      }
    }
    const nodes = item.match(EMPTY_INLINE_NODE_RE) ?? []
    const next = `${prefixRaw}${escapeTaskItemText(compactTitle)} ${nodes.join(' ')}`
    return line.slice(0, line.length - item.length) + next + eol
  })
  return lines.join('\n')
}

export interface TodosProgress {
  done: number
  // Sem as descartadas.
  total: number
  // Menor deadline das abertas.
  nextDeadline: string | null
  // Alguma aberta com deadline estourado.
  overdue: boolean
}

// Progresso derivado de cada nota TODOS, numa passada (vem das tasks com
// `parentNoteId`, não do Markdown).
export function todosProgressByNote(tasks: Task[], todayKey: string): Map<string, TodosProgress> {
  const map = new Map<string, TodosProgress>()
  for (const t of tasks) {
    if (!t.parentNoteId || isDropped(t)) continue
    let p = map.get(t.parentNoteId)
    if (!p) {
      p = { done: 0, total: 0, nextDeadline: null, overdue: false }
      map.set(t.parentNoteId, p)
    }
    p.total++
    if (isDone(t)) {
      p.done++
      continue
    }
    if (t.dueDate !== null && (p.nextDeadline === null || t.dueDate < p.nextDeadline)) p.nextDeadline = t.dueDate
    if (overdueKind(t, todayKey) === 'deadline') p.overdue = true
  }
  return map
}

const TASK_REF_IDS_RE = /<task-ref data-id="([^"]+)"/g

// Ids de todas as pills `<task-ref>` do conteúdo.
export function taskRefIds(markdown: string): Set<string> {
  return new Set([...markdown.matchAll(TASK_REF_IDS_RE)].map((m) => m[1]))
}

// ─── Group by da lista ──────────────────────────────────────────────────────

export type TaskGroupBy = 'date' | 'project' | 'status' | 'todos'

export interface TaskSection {
  key: string
  label: string
  // overdue = vermelho (Overdue); late = amarelo (Slipped).
  tone?: 'overdue' | 'late'
  // Subtítulos (Group by projeto/TODOS): label null = sem subtítulo.
  subgroups?: Array<{ label: string | null; tasks: Task[] }>
  // Todas as tasks da seção, na ordem de exibição.
  tasks: Task[]
  // Seção Done: as anteriores à janela de 14 dias ("Show older (N)").
  older?: Task[]
  // Seção que começa recolhida (Done/Dropped).
  collapsible: boolean
}

const DATE_SECTIONS: Array<{ key: keyof TaskGroups; label: string }> = [
  { key: 'inProgress', label: 'In progress' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'slipped', label: 'Slipped' },
  { key: 'today', label: 'Today' },
  { key: 'thisWeek', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'noDate', label: 'No date' },
  { key: 'done', label: 'Done' },
]

// Seções da lista conforme o Group by (seções vazias ficam de fora).
export function groupTasksBy(
  mode: TaskGroupBy,
  tasks: Task[],
  todayKey: string,
  notebooks: Notebook[],
  statuses: TaskStatusDef[],
  todosById: Map<string, TodosInfo>
): TaskSection[] {
  // Seção Done: janela de 14 dias + as mais antigas à parte.
  const doneSection = (label: string, closed: Task[]): TaskSection => {
    const { recent, older } = splitDoneWindow(closed, todayKey)
    return { key: 'done', label, tasks: recent, older, collapsible: true }
  }
  let sections: TaskSection[]
  if (mode === 'date') {
    const groups = groupTasks(tasks, todayKey)
    sections = DATE_SECTIONS.map(({ key, label }) =>
      key === 'done'
        ? doneSection(label, groups.done)
        : {
            key,
            label,
            tone: key === 'overdue' ? 'overdue' : key === 'slipped' ? 'late' : undefined,
            tasks: groups[key],
            collapsible: false,
          }
    )
  } else if (mode === 'status') {
    const withStatus = (s: TaskStatus) => tasks.filter((t) => t.status === s)
    const known = new Set(statuses.map((s) => s.id))
    // Abertos na ordem do registro; ids fora do registro (excluídos em outra
    // janela) aparecem como abertos, com o id como nome.
    const orphans = [...new Set(tasks.map((t) => t.status))].filter((id) => !known.has(id))
    const open = [
      ...openStatuses(statuses).map((s) => ({ id: s.id, name: s.name })),
      ...orphans.map((id) => ({ id, name: id })),
    ]
    sections = [
      ...open.map(({ id, name }) => ({
        key: id,
        label: name,
        tasks: withStatus(id).sort(compareTasks),
        collapsible: false,
      })),
      doneSection(statusName('done', statuses), withStatus('done')),
      {
        key: 'dropped',
        label: statusName('dropped', statuses),
        tasks: withStatus('dropped').sort(byCompletedDesc),
        collapsible: true,
      },
    ]
  } else if (mode === 'todos') {
    // Uma seção por nota TODOS (cruza projetos): subtítulo = projeto de cada
    // task; "No TODOS" no fim.
    const nameById = new Map(notebooks.map((nb) => [nb.id, nb.name || 'unnamed']))
    const byTodos = byTodosId(tasks.filter(isOpen), todosById)
    sections = [...byTodos.keys()].map((todosId) => {
      const byProject = new Map<string, Task[]>()
      for (const t of byTodos.get(todosId)!) {
        const list = byProject.get(t.notebookId) ?? []
        list.push(t)
        byProject.set(t.notebookId, list)
      }
      const subgroups = [...byProject.entries()]
        .map(([id, list]) => ({ label: nameById.get(id) ?? 'unnamed', tasks: list.sort(compareTasks) }))
        .sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''))
      return {
        key: `todos:${todosId ?? ''}`,
        label: todosId === null ? 'No TODOS' : todosLabel(todosById, todosId),
        subgroups,
        tasks: subgroups.flatMap((sg) => sg.tasks),
        collapsible: false,
      }
    })
    sections.push(doneSection('Done', tasks.filter((t) => !isOpen(t))))
  } else {
    const byNotebook = new Map<string, Task[]>()
    for (const t of tasks) {
      if (!isOpen(t)) continue
      const list = byNotebook.get(t.notebookId) ?? []
      list.push(t)
      byNotebook.set(t.notebookId, list)
    }
    const known = new Set(notebooks.map((nb) => nb.id))
    const order = [
      ...notebooks.map((nb) => ({ id: nb.id, name: nb.name || 'unnamed' })),
      ...[...byNotebook.keys()].filter((id) => !known.has(id)).map((id) => ({ id, name: 'unnamed' })),
    ]
    sections = order.map(({ id, name }) => {
      const subgroups = subgroupsByTodos(byNotebook.get(id) ?? [], todosById)
      return {
        key: `project:${id}`,
        label: name,
        subgroups,
        tasks: subgroups.flatMap((g) => g.tasks),
        collapsible: false,
      }
    })
    sections.push(doneSection('Done', tasks.filter((t) => !isOpen(t))))
  }
  return sections.filter((s) => s.tasks.length > 0 || (s.older?.length ?? 0) > 0)
}

function todosLabel(todosById: Map<string, TodosInfo>, id: string): string {
  return todosById.get(id)?.title.trim() || 'Untitled'
}

// Tasks por TODOS: as TODOS por título (alfabético), sem TODOS (chave null) no
// fim. Pai inexistente conta como sem TODOS.
export function byTodosId(tasks: Task[], todosById: Map<string, TodosInfo>): Map<string | null, Task[]> {
  const groups = new Map<string | null, Task[]>()
  for (const t of tasks) {
    const key = t.parentNoteId && todosById.has(t.parentNoteId) ? t.parentNoteId : null
    const list = groups.get(key) ?? []
    list.push(t)
    groups.set(key, list)
  }
  const ids = [...groups.keys()]
    .filter((k): k is string => k !== null)
    .sort((a, b) => todosLabel(todosById, a).localeCompare(todosLabel(todosById, b)))
  const ordered = new Map<string | null, Task[]>(ids.map((id) => [id, groups.get(id)!]))
  const none = groups.get(null)
  if (none) ordered.set(null, none)
  return ordered
}

// Subtítulos por TODOS dentro do projeto: sem TODOS primeiro (sem subtítulo),
// depois as TODOS em ordem alfabética.
function subgroupsByTodos(
  tasks: Task[],
  todosById: Map<string, TodosInfo>
): Array<{ label: string | null; tasks: Task[] }> {
  const groups = byTodosId(tasks, todosById)
  const none = groups.get(null)
  const named = [...groups.entries()]
    .filter(([id]) => id !== null)
    .map(([id, list]) => ({ label: todosLabel(todosById, id!), tasks: list.sort(compareTasks) }))
  return none ? [{ label: null, tasks: none.sort(compareTasks) }, ...named] : named
}

// ─── Projeto por `#Nome` (quick add e bloco /tasks) ─────────────────────────

export function normalizeName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

// Nome aparado e cortado em `max`, e o item de `others` (fora o de `exceptId`) que
// já tem esse nome, sem caixa nem acento (`clash`, ou null). Nome vazio devolve
// `name: ''` sem colisão: quem chama diz que o nome é obrigatório e monta a
// própria mensagem de colisão.
export function uniqueName<T extends { id: string; name: string }>(
  name: string,
  max: number,
  others: T[],
  exceptId: string | null
): { name: string; clash: T | null } {
  const trimmed = name.trim().slice(0, max)
  if (!trimmed) return { name: '', clash: null }
  const wanted = normalizeName(trimmed)
  return { name: trimmed, clash: others.find((o) => o.id !== exceptId && normalizeName(o.name) === wanted) ?? null }
}

// Caderno cujo nome, sem espaços/acentos, casa com `name` (sem o `#`).
// O Calendar nunca é projeto.
export function findProjectByTag(notebooks: Notebook[], name: string): Notebook | undefined {
  const wanted = normalizeName(name)
  return notebooks.find(
    (n) => n.id !== CALENDAR_NOTEBOOK_ID && normalizeName(n.name).replace(/\s+/g, '') === wanted
  )
}

// ─── Bloco /tasks nas notas ─────────────────────────────────────────────────

export type TasksBlockPeriod = 'today' | 'overdue' | 'this week' | 'all'

export interface TasksBlockFilter {
  period: TasksBlockPeriod
  notebookId: string | null
  // `#Nome` sem caderno correspondente (o bloco fica vazio, com aviso).
  unknownProject?: string
}

// Filtro do bloco: `today`, `overdue`, `this week`/`week`, `all` e um
// `#Projeto`. Vazio = this week.
export function parseTasksFilter(text: string, notebooks: Notebook[]): TasksBlockFilter {
  const filter: TasksBlockFilter = { period: 'this week', notebookId: null }
  for (const word of text.trim().split(/\s+/)) {
    const lower = word.toLowerCase()
    if (word.length > 1 && word.startsWith('#')) {
      const nb = findProjectByTag(notebooks, word.slice(1))
      if (nb) filter.notebookId = nb.id
      else filter.unknownProject = word.slice(1)
    } else if (lower === 'today' || lower === 'overdue' || lower === 'all') {
      filter.period = lower
    } else if (lower === 'week') {
      filter.period = 'this week'
    }
  }
  return filter
}

// Tasks abertas do bloco, por data de planejamento. `this week` inclui as
// atrasadas e as que saíram de To do (Doing, Waiting…), mesmo sem data.
export function filterTasksForBlock(
  tasks: Task[],
  filter: TasksBlockFilter,
  todayKey: string
): Task[] {
  if (filter.unknownProject) return []
  const weekEnd = endOfWeekKey(todayKey)
  return tasks
    .filter((t) => {
      if (!isOpen(t)) return false
      if (filter.notebookId !== null && t.notebookId !== filter.notebookId) return false
      const plan = planDate(t)
      const late = isOverdue(t, todayKey)
      switch (filter.period) {
        case 'today':
          return !late && plan === todayKey
        case 'overdue':
          return late
        case 'this week':
          return late || isStarted(t) || (plan !== null && plan <= weekEnd)
        case 'all':
          return true
      }
    })
    .sort(compareTasks)
}

// Texto legível do bloco (cópia para o clipboard): a lista, não o filtro.
export function renderTasksBlockText(
  filterText: string,
  tasks: Task[],
  todosTitle: (noteId: string) => string | undefined
): string {
  const lines = [`Tasks — ${filterText.trim() || 'this week'}`]
  if (tasks.length === 0) lines.push('(no tasks)')
  for (const t of tasks) {
    const plan = planDate(t)
    const dates = [
      plan ? formatDueShort(plan) : '',
      t.dueDate && t.dueDate !== plan ? `deadline ${formatDueShort(t.dueDate)}` : '',
    ].filter(Boolean)
    const parent = t.parentNoteId ? todosTitle(t.parentNoteId) : undefined
    const prefix = parent !== undefined ? `TODOS ${parent.trim() || 'Untitled'}: ` : ''
    lines.push(`- [ ] ${prefix}${t.title}${dates.length ? ` (${dates.join(', ')})` : ''}`)
  }
  return lines.join('\n')
}

// ─── Recorrência ────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((parseKey(toKey).getTime() - parseKey(fromKey).getTime()) / DAY_MS)
}

function lastDayOfMonth(y: number, m0: number): number {
  return new Date(y, m0 + 1, 0).getDate()
}

// Dia do mês que a regra mensal segue a partir de `anchorKey`. Se a âncora foi
// limitada ao fim de um mês curto (31 → 28), volta ao dia original guardado em
// `rec.day`; senão vale o dia da âncora (a data pode ter sido editada).
function monthlyDay(rec: TaskRecurrence, anchorKey: string): number {
  const d = parseKey(anchorKey)
  const day = d.getDate()
  const clamped = day === lastDayOfMonth(d.getFullYear(), d.getMonth())
  return rec.freq === 'monthly' && rec.day && rec.day > day && clamped ? rec.day : day
}

// Primeira data após `fromKey` segundo a regra (mensal: dia `monthDay` do mês
// seguinte, limitado ao último dia do mês).
function stepOccurrence(rec: TaskRecurrence, fromKey: string, monthDay: number): string {
  if (rec.freq === 'daily') return addDaysKey(fromKey, 1)
  if (rec.freq === 'weekly') {
    const day = parseKey(fromKey).getDay()
    for (let i = 1; i <= 7; i++) {
      if (rec.days.includes((day + i) % 7)) return addDaysKey(fromKey, i)
    }
    return addDaysKey(fromKey, 7)
  }
  const d = parseKey(fromKey)
  const nd = new Date(d.getFullYear(), d.getMonth() + 1, 1)
  nd.setDate(Math.min(monthDay, lastDayOfMonth(nd.getFullYear(), nd.getMonth())))
  return toDateKey(nd.getFullYear(), nd.getMonth(), nd.getDate())
}

// Próxima ocorrência depois da âncora; nunca no passado (avança até hoje).
export function nextOccurrenceDate(rec: TaskRecurrence, anchorKey: string, todayKey: string): string {
  const monthDay = monthlyDay(rec, anchorKey)
  let next = stepOccurrence(rec, anchorKey, monthDay)
  while (next < todayKey) next = stepOccurrence(rec, next, monthDay)
  return next
}

// Próxima ocorrência de uma task recorrente concluída: mesmo título, projeto,
// TODOS, important, metadados e regra; nasce em To do, sem nota-corpo (o App
// copia a nota-corpo depois, com o checklist desmarcado). Mantém o formato
// das datas da original (só do date, só deadline, ou ambos com o mesmo
// intervalo entre eles).
export function buildNextOccurrence(
  task: Task,
  id: string,
  sortOrder: number,
  todayKey: string,
  now: number
): Task {
  const rec = task.recurrence!
  const anchor = planDate(task) ?? todayKey
  const next = nextOccurrenceDate(rec, anchor, todayKey)
  let scheduledDate: string | null = next
  let dueDate: string | null = null
  if (task.scheduledDate === null && task.dueDate !== null) {
    scheduledDate = null
    dueDate = next
  } else if (task.scheduledDate !== null && task.dueDate !== null) {
    dueDate = addDaysKey(next, daysBetween(task.scheduledDate, task.dueDate))
  }
  return {
    id,
    title: task.title,
    status: 'todo',
    notebookId: task.notebookId,
    noteId: null,
    dueDate,
    scheduledDate,
    parentNoteId: task.parentNoteId,
    important: task.important,
    recurrence: rec.freq === 'monthly' ? { freq: 'monthly', day: monthlyDay(rec, anchor) } : rec,
    recurrenceNextId: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    sourceNoteId: null,
    rescheduleCount: 0,
    sortOrder,
    doingSince: null,
    plannedDay: null,
    metadata: { ...task.metadata },
  }
}

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// "daily" | "weekly (Mon, Thu)" | "monthly"
export function describeRecurrence(rec: TaskRecurrence): string {
  if (rec.freq !== 'weekly') return rec.freq
  return `weekly (${rec.days.map((d) => WEEKDAY_SHORT[d]).join(', ')})`
}

// ─── Checklist da nota-corpo ────────────────────────────────────────────────

const CHECKLIST_RE = /^\s*- \[([ xX])\]/

export interface ChecklistProgress {
  done: number
  total: number
}

// Itens marcados/total do checklist (inclusive aninhados); sem itens → null.
export function checklistProgress(markdown: string): ChecklistProgress | null {
  let done = 0
  let total = 0
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(CHECKLIST_RE)
    if (!m) continue
    total++
    if (m[1] !== ' ') done++
  }
  return total === 0 ? null : { done, total }
}

// Cópia do corpo para a próxima ocorrência: desmarca os itens do checklist.
// Linhas com `<task-ref` (tasks vinculadas) ficam como estão.
export function uncheckChecklist(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => (line.includes('<task-ref') ? line : line.replace(/^(\s*- )\[[xX]\]/, '$1[ ]')))
    .join('\n')
}

// ─── Tool "Tasks" do chat ───────────────────────────────────────────────────

export type TasksQueryPeriod = 'overdue' | 'today' | 'this_week' | 'next_week' | 'open' | 'done_this_week'

export interface TasksQuery {
  period?: TasksQueryPeriod
  project?: string
  status?: string
  // Título da nota TODOS (contém, sem caixa/acentos).
  todos?: string
}

const QUERY_LIMIT = 100

function inRange(key: string | null, from: string, to: string): boolean {
  return key !== null && key >= from && key <= to
}

// Tasks que respondem à consulta da tool, em texto (uma por linha). Sem
// período nem status: as abertas.
export function queryTasksText(
  tasks: Task[],
  notebooks: Notebook[],
  q: TasksQuery,
  todayKey: string,
  checklist?: Map<string, ChecklistProgress>,
  statuses: TaskStatusDef[] = BUILTIN_STATUS_DEFS,
  resolveNoteTitle: (noteId: string) => string | undefined = () => undefined,
  isNoteArchived: (noteId: string) => boolean = () => false
): string {
  const todosTitle = (t: Task) => (t.parentNoteId ? resolveNoteTitle(t.parentNoteId) ?? null : null)
  const wantedTodos = q.todos?.trim() ? normalizeName(q.todos.trim()) : null
  let notebookId: string | null = null
  if (q.project) {
    const nb = findProjectByTag(notebooks, q.project.replace(/^#/, '').replace(/\s+/g, ''))
    if (!nb) return `No project named "${q.project}".`
    notebookId = nb.id
  }
  // O filtro aceita o id ou o nome do status (a tool expõe o nome dos custom).
  const wanted = q.status?.trim().toLowerCase()
  const statusId = wanted
    ? statuses.find((s) => s.id.toLowerCase() === wanted || s.name.toLowerCase() === wanted)?.id ?? q.status
    : undefined
  const weekEnd = endOfWeekKey(todayKey)
  const nextStart = addDaysKey(weekEnd, 1)
  const nextEnd = addDaysKey(weekEnd, 7)
  const matches = tasks
    .filter((t) => {
      if (notebookId !== null && t.notebookId !== notebookId) return false
      if (wantedTodos !== null && !normalizeName(todosTitle(t) ?? '').includes(wantedTodos)) return false
      if (statusId && t.status !== statusId) return false
      const plan = planDate(t)
      switch (q.period) {
        // Atrasada para o chat = deadline vencido ou plano passado, mesmo que
        // a task já tenha sido replanejada para frente.
        case 'overdue':
          return overdueKind(t, todayKey) !== null
        case 'today':
          return isOpen(t) && (plan === todayKey || t.dueDate === todayKey)
        case 'this_week':
          return (
            isOpen(t) &&
            (isOverdue(t, todayKey) || inRange(plan, todayKey, weekEnd) || inRange(t.dueDate, todayKey, weekEnd))
          )
        case 'next_week':
          return isOpen(t) && (inRange(plan, nextStart, nextEnd) || inRange(t.dueDate, nextStart, nextEnd))
        case 'done_this_week':
          return summaryMatches('doneWeek', t, todayKey)
        case 'open':
          return isOpen(t)
        default:
          return statusId ? true : isOpen(t)
      }
    })
    .sort(compareTasks)
  if (matches.length === 0) return 'No tasks match.'
  const names = new Map(notebooks.map((nb) => [nb.id, nb.name || 'unnamed']))
  const lines = matches
    .slice(0, QUERY_LIMIT)
    .map((t) =>
      taskLineForAi(
        t,
        todayKey,
        names.get(t.notebookId) ?? 'unnamed',
        checklist?.get(t.id) ?? null,
        statuses,
        todosTitle(t),
        !!t.parentNoteId && isNoteArchived(t.parentNoteId)
      )
    )
  if (matches.length > QUERY_LIMIT) lines.push(`(${matches.length - QUERY_LIMIT} more not shown)`)
  return lines.join('\n')
}

// Uma task em uma linha para os chats (tool `query_tasks` e contexto do chat
// das Anotações): status, título, projeto/TODOS (com `(archived)` se a TODOS
// está arquivada) e os metadados. O "planned for" (My Day) só sai quando o
// plannedDay é hoje ou cai no período pedido (`plannedRange`, da agenda): um
// plannedDay velho não é limpo na virada do dia e não vale mais.
export function taskLineForAi(
  t: Task,
  todayKey: string,
  projectName: string | null,
  checklist: ChecklistProgress | null,
  statuses: TaskStatusDef[] = BUILTIN_STATUS_DEFS,
  todosTitle: string | null = null,
  todosArchived = false,
  plannedRange: { from: string; to: string } | null = null
): string {
  const todos =
    todosTitle !== null ? `TODOS "${todosTitle.trim() || 'Untitled'}"${todosArchived ? ' (archived)' : ''}` : null
  const where = [projectName, todos]
    .filter(Boolean)
    .join(' / ')
  const late = overdueKind(t, todayKey)
  const planned =
    isOpen(t) &&
    t.plannedDay !== null &&
    (t.plannedDay === todayKey ||
      (plannedRange !== null && t.plannedDay >= plannedRange.from && t.plannedDay <= plannedRange.to))
  const meta = [
    t.scheduledDate ? `do ${t.scheduledDate}` : '',
    t.dueDate ? `deadline ${t.dueDate}` : '',
    planned ? `planned for ${t.plannedDay}` : '',
    late === 'deadline' ? 'deadline missed' : late === 'plan' ? 'do date passed' : '',
    t.rescheduleCount > 0 ? `postponed ${t.rescheduleCount}x` : '',
    t.important ? 'important' : '',
    t.recurrence ? `repeats ${describeRecurrence(t.recurrence)}` : '',
    checklist ? `checklist ${checklist.done}/${checklist.total}` : '',
  ].filter(Boolean)
  // Built-ins pelo id (compatível com o enum da tool); custom pelo nome.
  const status = isBuiltinStatus(t.status) ? t.status : statusName(t.status, statuses)
  return `- [${status}] ${t.title}${where ? ` — ${where}` : ''}${meta.length ? ` · ${meta.join(' · ')}` : ''}`
}
