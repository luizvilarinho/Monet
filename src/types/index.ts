export interface Notebook {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  // Cor do projeto nas visões de Tasks (token da paleta); null = neutro.
  color?: string | null
}

export interface Subject {
  id: string
  notebookId: string
  name: string
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface Note {
  id: string
  notebookId: string | null
  subjectId?: string | null
  title: string
  content: string
  tags: string[]
  date?: string | null
  createdAt: number
  updatedAt: number
  // Tipo de nota (`note_types`); null/ausente = sem tipo. Tipo, propriedades e
  // arquivamento são gravados só pelos setters (setNoteType/setNoteProperties/
  // setNoteArchived), nunca pelo saveNote.
  typeId?: string | null
  // Valores das propriedades: chave = id da MetadataDef (scope 'note'). Chaves
  // de defs de outro tipo ficam guardadas (voltam se o tipo voltar).
  properties?: Record<string, MetadataValue>
  // Arquivada em (ms); null/ausente = ativa. Gravado só pelo setter
  // `setNoteArchived`, nunca pelo saveNote.
  archivedAt?: number | null
}

// Nota sem o conteúdo (listas e títulos de notas linkadas).
export type NoteSummary = Pick<
  Note,
  'id' | 'notebookId' | 'title' | 'date' | 'createdAt' | 'updatedAt' | 'archivedAt'
>

// Linha leve da nota, sem conteúdo (árvore do roteador do RAG).
export type NoteOutline = Pick<
  Note,
  'id' | 'notebookId' | 'subjectId' | 'title' | 'typeId' | 'properties' | 'date' | 'createdAt' | 'updatedAt' | 'archivedAt'
>

// Id de um status do registro `task_statuses`: built-ins (todo/doing/done/
// dropped) ou custom (`st_<id>`).
export type TaskStatus = string

export interface TaskStatusDef {
  id: string
  name: string
  color: string | null
  sortOrder: number
  wipLimit: number | null
  builtin: boolean
}

// Visão salva: base + filtros da TasksView.
export interface TaskViewConfig {
  base: string
  project: string | null
  summary: string | null
  text: string
  groupBy: string | null
}

export interface TaskView {
  id: string
  name: string
  config: TaskViewConfig
  sortOrder: number
}

export type TaskRecurrence =
  | { freq: 'daily' }
  | { freq: 'weekly'; days: number[] } // 0 = domingo … 6 = sábado, ordenado, ≥ 1 dia
  | { freq: 'monthly'; day?: number } // mesmo dia do mês da data-âncora; `day` guarda o dia original (31 → 28 → 31)

// `dueDate` é chave de dia local `YYYY-MM-DD`; os timestamps são epoch ms.
export interface Task {
  id: string
  title: string
  status: TaskStatus
  // Projeto = caderno. `noteId` é a nota-corpo da task (no subject "Tasks"
  // desse caderno).
  notebookId: string
  noteId: string | null
  // `dueDate` = deadline (entrega); `scheduledDate` = quando vou fazer.
  dueDate: string | null
  scheduledDate: string | null
  // Nota TODOS (entregável) à qual a task pertence; null = sem TODOS. A
  // origem (`sourceNoteId`) é outra coisa: governa o sync de título (D6).
  parentNoteId: string | null
  // Prioridade leve: ordena primeiro dentro do grupo.
  important: boolean
  recurrence: TaskRecurrence | null
  // Ocorrência já gerada ao concluir esta task (evita gerar outra).
  recurrenceNextId: string | null
  createdAt: number
  updatedAt: number
  completedAt: number | null
  sourceNoteId: string | null
  rescheduleCount: number
  sortOrder: number
  // Quando entrou em `doing` (epoch ms); null fora de doing ou sem registro.
  doingSince: number | null
  // Dia (YYYY-MM-DD) em que a task foi planejada em "Plan today".
  plannedDay: string | null
  // Metadados personalizados: chave = id da MetadataDef; ausente = não anexado.
  metadata: Record<string, MetadataValue>
}

export type MetadataType = 'text' | 'number' | 'date' | 'checkbox' | 'select'

// Text: string; Number: number; Date: YYYY-MM-DD; Checkbox: boolean;
// Select: id da opção. null = propriedade anexada e sem valor.
export type MetadataValue = string | number | boolean | null

export interface SelectOption {
  id: string
  name: string
  color: string | null
}

// Definição de metadado. `scope` separa os metadados custom de task das
// propriedades de tipo de nota (D2); cada picker lista só o seu escopo.
export interface MetadataDef {
  id: string
  name: string
  type: MetadataType
  sortOrder: number
  createdAt: number
  scope: 'task' | 'note'
  // Tipo de nota dono da propriedade (só scope 'note').
  noteTypeId: string | null
  // Opções do select (null nos demais tipos).
  options: SelectOption[] | null
  // Mostrar o valor na lista de notas (máx. MAX_LIST_PROPERTIES por tipo).
  showInList: boolean
}

// Tipo de nota global e opcional. `builtin` não é renomeado nem excluído.
export interface NoteType {
  id: string
  name: string
  // Nome de ícone do conjunto fixo (TypeIcon); null = ícone padrão.
  icon: string | null
  color: string | null
  // Markdown aplicado em nota vazia ou em "New <tipo>".
  template: string | null
  sortOrder: number
  builtin: boolean
  createdAt: number
  // Board em cards do tipo (`note_types.board`, JSON); null = sem board.
  board: NoteBoardConfig | null
  // Log do tipo (`note_types.log`, JSON); null = Log desligado.
  log: NoteLogConfig | null
}

// Config do board de um tipo: colunas = valores de uma propriedade select ou
// checkbox; seções = outro select; até 3 campos no card; filtro opcional por
// checkbox. Ids de MetadataDef do próprio tipo (lidos com resolveBoard).
export interface NoteBoardConfig {
  columnDefId: string
  sectionDefId: string | null
  cardDefIds: string[]
  showTags: boolean
  hideEmpty: boolean
  filterDefId: string | null
}

// Config do Log de um tipo: soma e tendência de propriedades Number, agrupamento
// por Select ou Text; tudo opcional (lido com resolveLog).
export interface NoteLogConfig {
  sumDefId: string | null
  trendDefId: string | null
  groupDefId: string | null
}

// Hábito com meta semanal (trackers de constância). Não é task. Ordem = sortOrder.
export interface Tracker {
  id: string // `tr_${nanoid(8)}`
  // Aparado, 1..MAX_TRACKER_NAME, único sem caixa/acentos.
  name: string
  // Inteiro 1..7.
  weeklyTarget: number
  // Um valor de TASK_COLOR_PALETTE.
  color: string
  // Nome do TypeIcon (TYPE_ICONS).
  icon: string
  sortOrder: number
  // Tipo de nota vinculado (os dias vêm das notas do tipo); tipo inexistente = sem vínculo.
  linkedTypeId: string | null
  // Epoch ms; arquivado sai da faixa, da nota do dia e dos agentes.
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

// Uma marca manual por tracker por dia (`day` = YYYY-MM-DD local).
export interface TrackerMark {
  trackerId: string
  day: string
  createdAt: number
}

export type DocumentStatus = 'indexing' | 'available' | 'error'

export interface Document {
  id: string
  name: string
  originalPath?: string
  mime: string
  size: number
  status: DocumentStatus
  errorMessage?: string
  createdAt: number
  updatedAt: number
  docType: 'file' | 'folder'
  parentFolderId?: string
  lastModifiedMs?: number
  isExternal: boolean
  origin: 'user' | 'ai' | 'notes'
  // Apelido de exibição de pasta indexada (folder_aliases); ausente = `name`.
  alias?: string
}

// PDF, EPUB e vídeo dividem a MESMA tabela `books`; `format` é o discriminante
// que obriga o compilador a fazer cada consumidor dizer com qual dos três está
// lidando (é isso que substitui a separação em tabelas).
//
// `totalPages`/`lastPage` são o ordinal de leitura nos três formatos: número
// de página no PDF, índice de *location* no EPUB, segundos no vídeo. `zoom` é
// a escala de visualização persistida, comum aos três (no EPUB e no vídeo, o
// tamanho do texto).
interface BookBase {
  id: string
  title: string
  author: string | null
  filePath: string
  totalPages: number
  lastPage: number
  addedAt: number
  lastOpenedAt: number | null
  zoom: number
  // Língua base do livro (ISO 639-1 minúsculo, só a base: 'pt-BR' vira 'pt').
  // `null` = nunca verificado; `''` = verificado e não reconhecido ("—").
  language: string | null
}

export interface PdfBook extends BookBase {
  format: 'pdf'
}

export interface EpubBook extends BookBase {
  format: 'epub'
  // Posição exata de retomada. `lastPage` é só o ordinal aproximado; é o CFI
  // que devolve o leitor ao ponto certo dentro da location.
  cfi: string | null
  // Cache do `locations.save()` do epubjs — regerar as locations a cada
  // abertura custa tempo proporcional ao tamanho do livro.
  locationsJson: string | null
}

// Vídeo do YouTube com transcrição: `filePath` é o arquivo da transcrição com
// tempos (`books/<id>.video.json`) e `author` é o canal.
export interface VideoBook extends BookBase {
  format: 'video'
  // totalPages = duração em segundos; lastPage = posição em segundos inteiros.
  videoId: string
  resumeSec: number
}

export type Book = PdfBook | EpubBook | VideoBook

export interface BookHighlightRect {
  x: number
  y: number
  w: number
  h: number
}

export interface BookHighlight {
  id: string
  bookId: string
  page: number
  text: string
  color: string
  rects: BookHighlightRect[]
  // Âncora real do grifo no EPUB (CFI range; `rects` vai vazio nesse formato).
  // Ausente/null no PDF, onde a âncora é `page` + `rects`.
  cfi?: string | null
  createdAt: number
}

export interface BookQuote {
  id: string
  bookId: string
  page: number
  text: string
  targetNoteId: string | null
  createdAt: number
}

export type VocabularyKind = 'word' | 'expression' | 'sentence'

// Onde o item foi guardado no livro. No PDF, os offsets são os do texto juntado
// da página (a camada de texto do pdf.js é determinística para o mesmo
// documento) e `rects` são os mesmos retângulos normalizados que o grifo guarda.
export type VocabularyAnchor =
  | { format: 'pdf'; page: number; start: number; end: number; rects: BookHighlightRect[] }
  | { format: 'epub'; cfiRange: string }
  // No vídeo: `t` é o início (segundos) da frase onde a seleção começa; `from` e
  // `to` são os índices das palavras do arquivo da transcrição (`to` exclusivo).
  | { format: 'video'; t: number; from: number; to: number }

// Palavra, expressão ou frase guardada de um livro (aba Vocabulary). Sem estado
// de aprendizado: a lista só serve para reencontrar e levar ao caderno.
export interface VocabularyItem {
  id: string
  bookId: string
  text: string // como foi selecionado
  kind: VocabularyKind
  sentence: string // frase de origem; = text quando kind = 'sentence'
  sense: string | null // sentido nesta frase, ou a tradução da frase
  baseForm: string | null
  language: string // código base, copiado do livro ao guardar
  page: number // página no PDF; ordinal de location no EPUB (o mesmo do BookQuote)
  positionLabel: string // "p. 42" | "Chapter 3, 41%"
  anchor: VocabularyAnchor
  createdAt: string // ISO
  sentAt: string | null
  sentNotebookId: string | null
  sentNoteId: string | null
}

// Ciclo de um slash: `preparing` (card criado no Enter, montando o contexto;
// só em memória, nunca gravado) → `streaming` → `completed`, ou `error` (o
// `response` é a mensagem) ou `interrupted` (Stop ou falha no meio; `response`
// vazio = parado antes do primeiro texto). A linha do `/comando` no editor lê
// este status pelo `commandId` (igual ao `id` da resposta).
export type AiResponseStatus =
  | 'preparing'
  | 'streaming'
  | 'completed'
  | 'interrupted'
  | 'error'

export interface AiSource {
  documentId: string
  documentName: string
  chunkIndex: number
  snippet: string
}

export interface AiResponse {
  id: string
  noteId: string | null
  command: string
  query: string
  model: string
  response: string
  status: AiResponseStatus
  // Só em `preparing`: a etapa do preparo ("Searching the web…"). Não é gravado.
  statusText?: string
  createdAt: number
  commandId?: string | null
  sources?: AiSource[]
}

export interface AiModel {
  id: string
  name: string
  description?: string
  supportsVision?: boolean
  supportsTools?: boolean
}

export interface CommandDef {
  name: string
  description: string
  example: string
  takesQuery: boolean
  // Aceita query, mas roda sem ela.
  optionalQuery?: boolean
  calendarOnly?: boolean
  // Tratado pelo próprio editor (não chama a IA).
  local?: boolean
}

export interface CommandExecutionRequest {
  cmd: string
  query: string
  commandId: string
}
