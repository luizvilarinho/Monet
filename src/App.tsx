import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { check } from '@tauri-apps/plugin-updater'
import type { Update } from '@tauri-apps/plugin-updater'
import { nanoid } from 'nanoid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createNodeFromContent, type Editor as TiptapEditor } from '@tiptap/core'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import './App.css'
import { AiPanel, type RightTab } from './components/AiPanel/AiPanel'
import { OpenNotesPanel, type OpenCard } from './components/OpenNotes/OpenNotesPanel'
import { SideNotePanel } from './components/OpenNotes/SideNotePanel'
import { CalendarView } from './components/CalendarView/CalendarView'
import { ChatPanel } from './components/ChatPanel/ChatPanel'
import { appendToggleToContent } from './components/ChatPanel/SaveToNoteModal'
import { Library } from './components/Library/Library'
import { Mincer } from './components/Mincer/Mincer'
import { useMincerJob } from './hooks/useMincerJob'
import { useVideoStudy } from './hooks/useVideoStudy'
import { DocumentsModal } from './components/DocumentsModal/DocumentsModal'
import { KnowledgeBaseModal } from './components/KnowledgeBaseModal/KnowledgeBaseModal'
import { Editor } from './components/Editor/Editor'
import { EmptyEditor } from './components/Editor/EmptyEditor'
import { ArchivedBadge } from './components/Editor/ArchivedBadge'
import { NotebookList } from './components/NotebookList/NotebookList'
import { NotesChatPanel, type NotesChatExchange } from './components/NotesChat/NotesChatPanel'
import type { NoteMetaForAi } from './components/NotesChat/notesContext'
import { NotebookTasksSection } from './components/Sidebar/NotebookTasksSection'
import { codeFence, type NoteInsert } from './components/NotesChat/noteBlocks'
import { insertAsListContinuation } from './components/Editor/listContinuation'
import { Onboarding } from './components/Onboarding/Onboarding'
import { RelatedContent } from './components/RelatedContent/RelatedContent'
import { SettingsModal, type SettingsSection } from './components/Settings/SettingsModal'
import { UpdaterDialog } from './components/UpdaterDialog/UpdaterDialog'
import { SearchPalette } from './components/SearchPalette/SearchPalette'
import { MarkNotePicker } from './components/SearchPalette/MarkNotePicker'
import { MarksView, type UndoResolveResult } from './components/MarksView/MarksView'
import { TagView } from './components/TagView/TagView'
import { Sidebar } from './components/Sidebar/Sidebar'
import { TasksView } from './components/TasksView/TasksView'
import type { NewTaskDraft } from './components/TasksView/TasksHeader'
import { TasksEnvProvider, type TasksEnv } from './components/TasksView/TasksEnv'
import { StatusManagerModal } from './components/TasksView/StatusManagerModal'
import { MetadataManagerModal } from './components/TasksView/MetadataManagerModal'
import { NoteTypesModal } from './components/NoteTypes/NoteTypesModal'
import { TrackerChips } from './components/Trackers/TrackerChips'
import { TrackersModal } from './components/Trackers/TrackersModal'
import { NoteBoard } from './components/NoteBoard/NoteBoard'
import { NoteBoardModalNav } from './components/NoteBoard/NoteBoardModalNav'
import { NoteLog } from './components/NoteLog/NoteLog'
import { NoteTypePicker } from './components/NoteTypes/NoteTypePicker'
import { NotePropertiesBar } from './components/NoteTypes/NotePropertiesBar'
import { PaperLibraryBar } from './components/NoteTypes/PaperLibraryBar'
import { TodosPanel } from './components/NoteTypes/TodosPanel'
import { TodosMigrationModal } from './components/NoteTypes/TodosMigrationModal'
import { ProjectsBoard } from './components/TasksView/ProjectsBoard'
import { TodosBoard } from './components/TasksView/TodosBoard'
import { TodayBoard } from './components/TasksView/TodayBoard'
import {
  EPHEMERAL_VIEW,
  resolveMainView,
  type TasksMainView,
} from './components/TasksView/views'
import { WeekBoard } from './components/TasksView/WeekBoard'
import { MonthBoard } from './components/TasksView/MonthBoard'
import { DeadlinesBoard } from './components/TasksView/DeadlinesBoard'
import { KanbanBoard } from './components/TasksView/KanbanBoard'
import { DueTodayBlock } from './components/TasksView/DueTodayBlock'
import { WeeklyReview } from './components/TasksView/WeeklyReview'
import { TaskPropertiesBar } from './components/TasksView/TaskPropertiesBar'
import { TaskEditorModal } from './components/TasksView/TaskEditorModal'
import { TaskModalEditor } from './components/TasksView/TaskModalEditor'
import type { TaskChanges } from './components/TasksView/useTaskKeyboard'
import { Toolbar, type ActiveMode } from './components/Toolbar/Toolbar'
import { ShortcutsOverlay } from './components/ShortcutsOverlay/ShortcutsOverlay'
import { ShellToast, type ShellNotice } from './components/ShellToast/ShellToast'
import { X as XIcon } from '@phosphor-icons/react'
import { useAi } from './hooks/useAi'
import {
  activateChatConversation,
  chatConversationExists,
  createPreloadedChatConversation,
  deleteNotebookChatFolder,
  getLinkedChatConversationId,
  linkResponseToChatConversation,
  moveNotebookChatFolder,
  unlinkResponseFromChat,
} from './hooks/useChat'
import { useNotebooks } from './hooks/useNotebooks'
import { useNotes } from './hooks/useNotes'
import { useNotesIndexSync } from './hooks/useNotesIndexSync'
import { useReminders } from './hooks/useReminders'
import { useSubjects } from './hooks/useSubjects'
import { useTasks } from './hooks/useTasks'
import { useTaskStatuses } from './hooks/useTaskStatuses'
import { useMetadataDefs } from './hooks/useMetadataDefs'
import { useNoteTypes } from './hooks/useNoteTypes'
import { useTrackers } from './hooks/useTrackers'
import { useConfirm } from './hooks/useConfirm'
import {
  canHaveType,
  isTodosNote,
  migrateProperties,
  propertiesForAi,
  TODOS_DEFAULT_TEMPLATE,
  TODOS_TYPE_ID,
  typeDefs,
} from './lib/noteTypes'
import { boardNotes, resolveBoard, withPropertyValue } from './lib/noteBoard'
import { logNewNoteNotebookId, logNotes, resolveLog } from './lib/noteLog'
import {
  buildTodosContent,
  missingPillLines,
  planTodosMigration,
  type MigrationRow,
} from './lib/todosMigration'
import { SIDEBAR_WIDTH_KEY, SIDEBAR_WIDE_WIDTH_KEY, WIDE_MAX_WIDTH } from './hooks/useSidebarResize'
import { useTaskViews } from './hooks/useTaskViews'
import { useToday } from './hooks/useToday'
import { useOpenNotes } from './hooks/useOpenNotes'
import { useNoteResponses } from './hooks/useNoteResponses'
import { AGENTS, findAgent } from './lib/agents'
import { buildAgentSystemPrompt } from './lib/agents/core'
import { CRITIQUE_TOO_SHORT } from './lib/agents/critique'
import {
  DEFINE_COMMANDS,
  findPreviousDefinition,
  formatPreviousDefinition,
  termSnippet,
} from './lib/agents/define'
import { docsSources, DOCS_NOT_FOUND, formatDocsContext } from './lib/agents/docs'
import { EXPAND_NO_TAVILY, EXPAND_SEARCH_FAILED } from './lib/agents/expand'
import { sinceSearch } from './lib/agents/radar'
import { prepareSinceContext } from './lib/agents/since'
import { RAG_REWRITE_MODEL_KEY, ragMessage, ragRetrieve, type RagCandidate } from './lib/rag'
import {
  agendaContents,
  formatAgendaContext,
  formatNoteDateMatch,
  matchNoteDates,
  selectAgenda,
  withWeekday,
  type AgendaInput,
  type NoteDateMatch,
} from './lib/agenda'
import { onAssistantNoteRequest } from './lib/assistantNoteBridge'
import type { AgentNoteRequest } from './lib/agentNotes'
import { agendaPlanSummaries, isPlanType, planSaveChanges } from './lib/planNotes'
import { loadReaderBooks, loadTrackersWeekText } from './lib/agents/agentData'
import { STUDY_PROFILE_TAG } from './lib/studyProfile'
import { RADAR_PROFILE_TAG } from './lib/radarProfile'
import {
  LANGUAGE_PROFILE_TAG,
  buildLanguageProfileTemplate,
  findLanguageProfile,
} from './lib/languageProfile'
import { defaultNotebooks } from './lib/vocabularyDestination'
import { isPaperType, paperNoteAuthors, paperProperties } from './lib/papers'
import { findReadingListNote, setUpPaperType } from './lib/paperSetup'
import { requestOpenBook } from './lib/libraryOpen'
import { emitTasksChanged } from './lib/tasksEvents'
import {
  getUpdatePreference,
  getSkippedVersion,
  isCheckDue,
  recordCheck,
  isMandatory,
  setSkippedVersion,
} from './lib/updater'
import { getAiBlockTitle, getToggleTitle, isPotentialCommandLine, responseCommandText } from './components/Editor/commandParser'
import {
  cleanNoteContentForAi,
  collectEmbedIds,
  COLWIDTHS_RE,
  loadEmbedResponses,
  stripRelatedTermTags,
} from './lib/noteFileText'
import {
  collectNoteMarks,
  stripMarkCitations,
  summarizeMarks,
  withoutNoteMarkTags,
  type MarkLabelFilter,
  type NoteMarkEntry,
  type NoteMarkHit,
} from './lib/noteMarks'
import { normalizeSearch } from './lib/noteSearch'
import { summarizeTags, tagKey } from './lib/noteTags'
import { ocrTextsForContent } from './lib/imageOcr'
import { RemindersProvider } from './components/Editor/RemindersContext'
import { TasksProvider } from './components/Editor/TasksContext'
import {
  checklistProgress,
  compareTasks,
  extractTaskRefTitles,
  INBOX_NOTEBOOK_ID,
  isDone,
  isOpen,
  isTaskBodyNote,
  isTasksSubject,
  normalizeName,
  parentTaskOf,
  QUICK_NOTES_NAME,
  rewriteTaskRefItemTitle,
  splitPipeTitle,
  summaryMatches,
  stripPipePrefix,
  TASK_SUMMARY_KEYS,
  TASKS_SUBJECT_NAME,
  taskProgressByNotebook,
  taskRefIds,
  tasksSubjectId,
  taskTitleLabel,
  todosProgressByNote,
  uncheckChecklist,
  type ProjectChoice,
  type TaskGroupBy,
  type TaskPatch,
  type TaskSummaryKey,
  type TodosInfo,
} from './lib/tasks'
import {
  CALENDAR_NOTEBOOK_ID,
  formatCalendarTitle,
  parseCalendarTitle,
  toDateKey,
} from './lib/calendar'
import { storage } from './storage'
import {
  deleteChatWebFolder,
  documentsSearchByIds,
  embedText,
  getNotebookVisibleDocumentIds,
  getNotebooksWithVisibleDocs,
  notesFolderDocId,
  replaceNotebookVisibility,
  resolveSearchableIds,
  type ChunkResult,
} from './lib/documents'
import {
  ALL_NOTES_SCOPE,
  applyOrder,
  loadGroupByType,
  loadNoteOrder,
  loadNoteSort,
  loadOrder,
  mergeOrder,
  saveGroupByType,
  saveNoteOrder,
  saveNoteSort,
  saveOrder,
  sortNotes,
  type NoteSort,
} from './lib/noteOrder'
import {
  hasOpenRouterKey,
  listOpenRouterModels,
  OPENROUTER_KEY_MISSING,
} from './lib/openrouter'
import {
  formatSearchResults,
  hasTavilyKey,
  webSearch,
} from './lib/search'
import type {
  AiModel,
  AiResponse,
  AiSource,
  CommandExecutionRequest,
  MetadataDef,
  MetadataValue,
  Note,
  Notebook,
  Subject,
  Task,
  TaskViewConfig,
} from './types'

function getSystemLanguage(): string {
  const stored = localStorage.getItem('monet:user-language')
  if (stored) return stored
  const detected = navigator.language || 'en'
  localStorage.setItem('monet:user-language', detected)
  return detected
}

const USER_LANGUAGE = getSystemLanguage()

// System prompt de cada agente, montado uma vez na carga do módulo.
const AGENT_PROMPTS = new Map(AGENTS.map((a) => [a.command.name, buildAgentSystemPrompt(a, USER_LANGUAGE)]))

// Teto de cada bloco de IA da nota enviado à parte (modo userText).
const AI_BLOCK_MAX_CHARS = 1500

const COLLAPSED_PANEL_WIDTH = 48

// Área principal, uma por vez: notas (padrão), Tasks, a lista de marcas, a
// lista de uma tag, o board de um tipo de nota ou o Log de um tipo de nota
// (coluna das notas, como a lista de uma tag).
type MainArea =
  | { kind: 'notes' }
  | { kind: 'tasks' }
  | { kind: 'marks' }
  | { kind: 'tag'; tag: string }
  | { kind: 'noteBoard'; typeId: string }
  | { kind: 'noteLog'; typeId: string }

const NOTES_AREA: MainArea = { kind: 'notes' }

// Nota do Quick Notes sem título, conteúdo e tipo: o Ctrl+N a reaproveita e
// ela não conta no Quick Notes da coluna.
function isBlankQuickNote(note: Note): boolean {
  return (
    note.notebookId === INBOX_NOTEBOOK_ID &&
    !note.subjectId &&
    !note.typeId &&
    !note.archivedAt &&
    note.title.trim() === '' &&
    note.content.trim() === ''
  )
}

function stripCommandLines(content: string): string {
  return content
    .split('\n')
    .filter((line) => !/^\/[a-zA-Z]/.test(line.trim()))
    // Marcador de parágrafo em branco (ver extensions.ts) vira linha em
    // branco de verdade no contexto enviado à IA.
    .map((line) => (line.trim() === '<br>' ? '' : line))
    .join('\n')
    .trim()
}

function expandEmbedBlocks(content: string, responses: AiResponse[]): string {
  if (!content.includes('<embed-block')) return content
  const byId = new Map(responses.map((r) => [r.id, r]))
  return content.replace(/<embed-block\b[^>]*><\/embed-block>/g, (match) => {
    const cmdMatch = match.match(/data-cmd="([^"]+)"/)
    if (!cmdMatch) return ''
    const response = byId.get(cmdMatch[1])
    if (!response) return ''
    const body = response.response.trim()
    if (!body) return ''
    const title = getAiBlockTitle(response.command, response.query)
    const quoted = body
      .split('\n')
      .map((l) => (l.length > 0 ? `> ${l}` : '>'))
      .join('\n')
    return `> **${title}**\n>\n${quoted}`
  })
}

function formatRagContext(chunks: ChunkResult[]): string {
  if (chunks.length === 0) return ''
  const blocks = chunks.map((c) => {
    const header = `[${c.documentName}, excerpt ${c.chunkIndex + 1}]`
    return `${header}\n${c.snippet}`
  })
  return `Relevant document excerpts from the notebook:\n\n${blocks.join('\n\n')}\n\n---`
}

function toIsoDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// Notas com alguma data no dia (data da nota ou propriedade de data do tipo,
// e as "em andamento"), fora do Calendar, das notas-corpo, das arquivadas e
// dos cadernos com a IA desligada.
function datedNotesForDay(
  notes: Note[],
  defs: MetadataDef[],
  dayKey: string,
  disabled: Set<string>
): Array<{ note: Note; match: NoteDateMatch }> {
  const out: Array<{ note: Note; match: NoteDateMatch }> = []
  for (const note of notes) {
    if (note.notebookId === CALENDAR_NOTEBOOK_ID || isTaskBodyNote(note) || note.archivedAt) continue
    if (note.notebookId && disabled.has(note.notebookId)) continue
    const match = matchNoteDates(note, defs, dayKey, dayKey)
    if (match) out.push({ note, match })
  }
  return out
}

function formatDatedNotesContext(entries: { title: string; content: string }[]): string {
  if (entries.length === 0) return ''
  const blocks = entries.map((e) => `[${e.title}]\n${e.content}`)
  return `Notes dated on this day:\n\n${blocks.join('\n\n')}\n\n---`
}

function buildUserMessage({
  command,
  description,
  query,
  noteContent,
  dateContext,
  searchContext,
  ragContext,
  agendaContext,
  datedNotesContext,
  noteHeading = 'Current note content',
  extraContext = [],
}: {
  command: string
  description: string
  query: string
  noteContent: string
  dateContext: string
  searchContext?: string
  ragContext?: string
  agendaContext?: string
  datedNotesContext?: string
  noteHeading?: string
  // Blocos do agente (metadados da nota, definição anterior, blocos de IA, aviso da web).
  extraContext?: string[]
}): string {
  const parts: string[] = []
  parts.push(dateContext)
  parts.push(`Command: ${command} - ${description}`)
  if (query.trim()) parts.push(`Parameter: ${query.trim()}`)
  if (ragContext) parts.push(`\n${ragContext}`)
  if (searchContext) parts.push(`\n${searchContext}`)
  if (agendaContext) parts.push(`\n${agendaContext}`)
  if (datedNotesContext) parts.push(`\n${datedNotesContext}`)
  for (const block of extraContext) parts.push(`\n${block}`)
  const cleanContent = noteContent.trim()
  if (cleanContent) {
    parts.push(`\n${noteHeading}:\n${cleanContent}`)
  }
  return parts.join('\n')
}

// Caderno de mesmo nome (sem diferenciar maiúsculas); o Calendar nunca conta.
function findNotebookByName(notebooks: Notebook[], name: string): Notebook | undefined {
  const key = name.trim().toLowerCase()
  return notebooks.find(
    (nb) => nb.id !== CALENDAR_NOTEBOOK_ID && nb.name.trim().toLowerCase() === key
  )
}

// "Quick Notes" é o nome do caderno fixo `inbox`: nenhum outro caderno o usa.
function isReservedNotebookName(name: string): boolean {
  return name.trim().toLowerCase() === QUICK_NOTES_NAME.toLowerCase()
}

const PANEL_OPEN_KEY = 'monet:panel-open'
// Onde a pessoa estava (caderno, subject e nota), retomado ao abrir o app.
const LAST_LOCATION_KEY = 'monet:last-location'

interface LastLocation {
  notebookId: string | null
  subjectId: string | null
  noteId: string | null
}

function readLastLocation(): LastLocation | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY) ?? 'null') as Partial<LastLocation> | null
    if (!parsed || typeof parsed !== 'object') return null
    const str = (v: unknown) => (typeof v === 'string' ? v : null)
    return { notebookId: str(parsed.notebookId), subjectId: str(parsed.subjectId), noteId: str(parsed.noteId) }
  } catch {
    return null
  }
}

// Campo de texto ou editor com o foco: os atalhos de uma tecla (`?`) não valem.
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  if (!el) return false
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
}

const MODE_KEYS: Record<string, ActiveMode> = { '1': 'notebook', '2': 'chat', '3': 'library', '4': 'mincer' }

function App() {
  const {
    notebooks,
    loaded: notebooksLoaded,
    loadFailed: notebooksLoadFailed,
    save: saveNotebook,
    create: createNotebook,
    remove: removeNotebook,
    setColor: setNotebookColor,
    saveError: notebookSaveError,
  } = useNotebooks()
  const {
    notes,
    loaded: notesLoaded,
    loadFailed: notesLoadFailed,
    save: saveNote,
    create: createNote,
    remove: removeNote,
    refresh: refreshNotes,
    setType: setNoteType,
    setProperties: setNoteProperties,
    setArchived: setNoteArchived,
    saveError: noteSaveError,
  } = useNotes()

  const [activeMode, setActiveMode] = useState<ActiveMode>(() => {
    const saved = localStorage.getItem('monet:active-mode')
    return saved === 'chat' || saved === 'library' || saved === 'mincer' ? saved : 'notebook'
  })
  const mincerJob = useMincerJob()
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null)
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null)
  const {
    subjects,
    save: saveSubject,
    remove: removeSubject,
    create: createSubject,
    reorder: reorderSubjects,
    refresh: refreshSubjects,
    saveError: subjectSaveError,
  } = useSubjects(activeNotebookId)
  const [activeId, setActiveId] = useState<string | null>(null)
  // When in All Notes (activeNotebookId === null), load subjects for the active note's notebook
  const allNotesNoteNotebookId = activeNotebookId === null
    ? (notes.find((n) => n.id === activeId)?.notebookId ?? null)
    : null
  const { subjects: allNotesSubjects } = useSubjects(allNotesNoteNotebookId)
  const effectiveSubjects = activeNotebookId === null ? allNotesSubjects : subjects
  // Subjects da coluna de cadernos: o subject "Tasks" (contêiner das notas-corpo)
  // fica fora, mas continua no banco e no state.
  const columnSubjects = useMemo(() => subjects.filter((s) => !isTasksSubject(s)), [subjects])
  const [search, setSearch] = useState('')
  // Painel direito: o estado que o usuário escolhe no botão "Panel" fica salvo.
  const [aiOpen, setAiOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_OPEN_KEY) !== '0'
    } catch {
      return true
    }
  })
  // Overlay "Keyboard shortcuts" (`?` ou Ctrl+/) e aviso curto da casca.
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [notice, setNotice] = useState<ShellNotice | null>(null)
  const dismissNotice = useCallback(() => setNotice(null), [])
  // Aba da coluna direita (AI = cards dos slash commands; Chat = chat do
  // caderno; Open = notas abertas hoje e a nota lateral).
  const [rightTab, setRightTabState] = useState<RightTab>(() => {
    try {
      const saved = localStorage.getItem('monet:notes-right-tab')
      return saved === 'chat' || saved === 'open' ? saved : 'ai'
    } catch {
      return 'ai'
    }
  })
  const setRightTab = useCallback((tab: RightTab) => {
    setRightTabState(tab)
    try {
      localStorage.setItem('monet:notes-right-tab', tab)
    } catch {
      /* ignorar */
    }
  }, [])
  // Trecho do "Ask AI" da toolbar de seleção, consumido pelo NotesChatPanel.
  const [pendingNotesQuote, setPendingNotesQuote] = useState<string | null>(null)
  // "Chat" de um card da aba AI, consumido pelo NotesChatPanel (IA-03).
  const [pendingChatExchange, setPendingChatExchange] = useState<NotesChatExchange | null>(null)
  // Pedido sobre uma marca da nota (lista Marks, Ctrl+P, `==` do chat):
  // `reveal` abre a nota na marca (cursor, menu e flash); `resolve` desfaz a
  // marca pelo Editor, que confere a marca pelo índice e pelo texto.
  const [pendingNoteReveal, setPendingNoteReveal] = useState<{
    noteId: string
    index: number
    text: string
    nonce: number
    action: 'reveal' | 'resolve'
  } | null>(null)
  // Clique num `==texto==` do chat com várias notas correspondentes: seletor
  // de candidatas (R11). Zero correspondências também passa por aqui — o
  // seletor vira o feedback "essa marca não existe mais".
  const [markPicker, setMarkPicker] = useState<{ text: string; hits: NoteMarkHit[] } | null>(null)
  // Sequência dos pedidos (contador incremental: Date.now() colidiria no
  // mesmo milissegundo e o segundo pedido seria engolido).
  const revealSeqRef = useRef(0)
  // Área principal (MainArea). Tasks, marcas e tag ocupam a coluna das notas;
  // o board de tipo ocupa a área inteira. Uma por vez.
  const [mainArea, setMainArea] = useState<MainArea>(NOTES_AREA)
  // Entrada virtual "Tasks" do NotebookList: a TasksView ocupa o slot da
  // Sidebar; a task selecionada é a que tem a nota-corpo aberta no editor.
  const tasksViewOpen = mainArea.kind === 'tasks'
  // Lista transversal na coluna das notas (como a TasksView): as marcas, com
  // o filtro de rótulo, ou as notas de uma tag.
  const marksViewOpen = mainArea.kind === 'marks'
  const tagViewTag = mainArea.kind === 'tag' ? mainArea.tag : null
  const [marksFilter, setMarksFilter] = useState<MarkLabelFilter>(null)
  const [selectedMark, setSelectedMark] = useState<{ noteId: string; index: number } | null>(null)
  // Instância do Tiptap da nota aberta (inserir resposta do chat na nota).
  const notesEditorRef = useRef<TiptapEditor | null>(null)
  const [hasEditor, setHasEditor] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Seção em que o Settings abre (o Mincer abre direto na dele).
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>(undefined)
  const [documentsModalNotebookId, setDocumentsModalNotebookId] = useState<string | null>(null)
  const [notebooksWithDocs, setNotebooksWithDocs] = useState<Set<string>>(new Set())
  const [kbOpen, setKbOpen] = useState(false)
  // Pastas monitoradas em erro, para o ponto no ícone da KB.
  const [kbFolderErrors, setKbFolderErrors] = useState(0)
  const [hasApiKey, setHasApiKey] = useState<boolean>(false)
  const [apiKeyChecked, setApiKeyChecked] = useState<boolean>(false)
  const [onboardingActive, setOnboardingActive] = useState<boolean>(
    () => localStorage.getItem('onboarding_completed') !== '1'
  )
  const [models, setModels] = useState<AiModel[]>([])
  const [modelsLoading, setModelsLoading] = useState<boolean>(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [modelId, setModelId] = useState<string | null>(null)
  const [notebookWidth, setNotebookWidth] = useState(() => {
    const saved = parseInt(localStorage.getItem('monet:notebook-width') ?? '', 10)
    return isNaN(saved) ? 180 : saved
  })
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = parseInt(localStorage.getItem(SIDEBAR_WIDTH_KEY) ?? '', 10)
    return isNaN(saved) ? 220 : saved
  })
  // Largura própria da coluna Tasks/Anotações com os cadernos ocultos.
  const [wideSidebarWidth, setWideSidebarWidth] = useState(() => {
    const saved = parseInt(localStorage.getItem(SIDEBAR_WIDE_WIDTH_KEY) ?? '', 10)
    return isNaN(saved) ? sidebarWidth : saved
  })
  const [notebookCollapsed, setNotebookCollapsed] = useState(
    () => localStorage.getItem('monet:notebook-collapsed') === '1'
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('monet:sidebar-collapsed') === '1'
  )
  const [focusMode, setFocusMode] = useState(false)
  const focusModeRef = useRef(focusMode)
  focusModeRef.current = focusMode
  // Botão "Panel": o modo foco esconde o painel direito, então no foco o
  // botão sai do foco e mostra o painel. A escolha fica salva.
  function handleTogglePanel() {
    const next = focusMode ? true : !aiOpen
    if (focusMode) setFocusMode(false)
    setAiOpen(next)
    try {
      localStorage.setItem(PANEL_OPEN_KEY, next ? '1' : '0')
    } catch {
      /* sem storage: vale só nesta sessão */
    }
  }
  // Caderno-projeto filtrado na TasksView (null = todos).
  const [tasksFilter, setTasksFilter] = useState<string | null>(null)
  // Filtro da faixa de resumo da TasksView (null = lista agrupada por data).
  const [tasksSummaryFilter, setTasksSummaryFilter] = useState<TaskSummaryKey | null>(null)
  // Visão da área principal das Tasks: lista (TasksView + nota-corpo) ou
  // Week/Kanban board/Weekly review ocupando tudo à direita do NotebookList.
  // O review nunca é lembrado.
  const [tasksMainView, setTasksMainViewState] = useState<TasksMainView>(() => {
    try {
      const view = resolveMainView(localStorage.getItem('monet:tasks-main-view'))
      return view === EPHEMERAL_VIEW ? 'list' : view
    } catch {
      return 'list'
    }
  })
  const setTasksMainView = useCallback((view: TasksMainView) => {
    const next = resolveMainView(view)
    setTasksMainViewState(next)
    if (next === EPHEMERAL_VIEW) return
    try {
      localStorage.setItem('monet:tasks-main-view', next)
    } catch {
      /* ignorar */
    }
  }, [])
  // Busca de texto (título/TODOS) aplicada a todas as visões de Tasks.
  const [tasksSearch, setTasksSearch] = useState('')
  const [statusManagerOpen, setStatusManagerOpen] = useState(false)
  // "Manage properties" aberto (focusId = definição focada ao abrir, pelo lápis da task).
  const [metadataManager, setMetadataManager] = useState<{ focusId: string | null } | null>(null)
  // "Note types" aberto (focusTypeId = tipo selecionado ao abrir; reorder =
  // aberto por "Reorder types…" da lista de notas; board = rolado até a seção
  // Board, pelo "Board settings"; log = rolado até a seção Log, pelo "Settings" do Log).
  const [noteTypesOpen, setNoteTypesOpen] = useState<{
    focusTypeId: string | null
    reorder?: boolean
    board?: boolean
    log?: boolean
  } | null>(null)
  // "Trackers" aberto (gestão dos hábitos do Calendar).
  const [trackersOpen, setTrackersOpen] = useState(false)
  const { confirm, choose, modal: confirmModal } = useConfirm()
  // Group by da lista de tasks.
  const [tasksGroupBy, setTasksGroupByState] = useState<TaskGroupBy>(() => {
    try {
      const saved = localStorage.getItem('monet:tasks-group-by')
      // 'group' (antes dos TODOS) é lido como 'todos', sem regravar.
      if (saved === 'group' || saved === 'todos') return 'todos'
      return saved === 'project' || saved === 'status' ? saved : 'date'
    } catch {
      return 'date'
    }
  })
  const setTasksGroupBy = useCallback((mode: TaskGroupBy) => {
    setTasksGroupByState(mode)
    try {
      localStorage.setItem('monet:tasks-group-by', mode)
    } catch {
      /* ignorar */
    }
  }, [])
  const [previewMode, setPreviewMode] = useState(false)
  const [searchPaletteOpen, setSearchPaletteOpen] = useState(false)
  const [exportSuccess, setExportSuccess] = useState(false)
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [noteOrder, setNoteOrder] = useState<string[]>(() => loadNoteOrder())
  const [notebookOrder, setNotebookOrder] = useState<string[]>(() => loadOrder('monet:notebook-order'))
  const calendarNotebookId = CALENDAR_NOTEBOOK_ID

  const [updateDialog, setUpdateDialog] = useState<{
    update: Update
    mandatory: boolean
    autoStart: boolean
  } | null>(null)

  // Erro de um slash da nota aberta com a coluna direita fechada: a coluna
  // abre na aba AI (com ela aberta, a aba AI ganha o indicador).
  const { responses, prepare, setPrepareStatus, start, stopResponse, addErrorCard, removeResponse } = useAi(activeId, {
    onError: () => {
      if (aiOpenRef.current && !focusModeRef.current) return
      setFocusMode(false)
      setAiOpen(true)
      setRightTab('ai')
    },
  })

  const today = useToday()
  // Cópia da nota-corpo para a ocorrência nova de uma recorrente (definida abaixo).
  const copyBodyNoteRef = useRef<(from: Task, occurrence: Task) => void>(() => {})
  const {
    tasks,
    tasksById,
    loaded: tasksLoaded,
    loadFailed: tasksLoadFailed,
    createTasks,
    updateTask,
    updateTasks,
    deleteTasks,
    reassignStatus,
    stripMetadata,
    reload: reloadTasks,
    saveError: tasksSaveError,
  } = useTasks({ onOccurrenceCreated: (from, occurrence) => copyBodyNoteRef.current(from, occurrence) })
  // Registro de status e visões salvas (SQLite, compartilhados entre janelas).
  const {
    statuses: statusRegistry,
    create: createStatus,
    rename: renameStatus,
    update: updateStatus,
    remove: removeStatus,
    reorder: reorderStatuses,
    saveError: statusSaveError,
  } = useTaskStatuses({ onRemoved: (id) => reassignStatus(id, 'todo') })
  // Definições de metadados personalizados (globais, compartilhadas entre janelas).
  const metadata = useMetadataDefs({ onRemoved: (id) => stripMetadata(id) })
  // Tipos de nota e propriedades (scope 'note'). Excluir tipo/propriedade
  // limpa as notas no banco; a memória relê (só com o modal aberto, sem
  // digitação em voo no editor).
  const noteTypes = useNoteTypes({
    onRemoved: () => {
      void refreshNotes().catch((err) => console.error('failed to reload notes', err))
      // O banco limpou o vínculo dos trackers com o tipo apagado; sem reler, um
      // tracker salvo depois nesta janela regravaria o vínculo antigo.
      void trackers.reload()
    },
  })
  // Trackers de constância (hábitos com meta semanal) e as marcas por dia.
  const trackers = useTrackers({ notes, todayKey: today })
  const {
    views: savedViews,
    create: createSavedView,
    rename: renameSavedView,
    remove: removeSavedView,
    saveError: viewsSaveError,
  } = useTaskViews()
  const { disabledNotebookIds, setNotebookIndexEnabled } = useNotesIndexSync({
    notes,
    notesLoaded,
    notebooks,
    notebooksLoaded,
    tasks,
    tasksLoaded,
    tasksLoadFailed,
    statuses: statusRegistry,
    noteTypes: noteTypes.types,
    noteDefs: noteTypes.defs,
    loadFailed: notesLoadFailed || notebooksLoadFailed,
    hasApiKey,
    activeNoteId: activeId,
  })

  // ─── Tasks: projeto = caderno; corpo = nota no subject "Tasks" dele ──────
  const notesRef = useRef(notes)
  notesRef.current = notes
  const notebooksRef = useRef(notebooks)
  notebooksRef.current = notebooks

  // ─── TODOS: nota entregável que agrupa tasks (`parentNoteId`) ────────────
  // Mapa estável enquanto id/título/caderno das TODOS não mudam (digitar numa
  // nota não recria). Pai fora do mapa (apagado por outra janela) = sem TODOS.
  const todosKey = useMemo(
    () => JSON.stringify(notes.filter(isTodosNote).map((n) => [n.id, n.title, n.notebookId, !!n.archivedAt])),
    [notes]
  )
  const todosById = useMemo(() => {
    const entries = JSON.parse(todosKey) as Array<[string, string, string | null, boolean]>
    return new Map<string, TodosInfo>(
      entries.map(([id, title, notebookId, archived]) => [id, { id, title, notebookId, archived }])
    )
  }, [todosKey])
  const todosOptions = useMemo(() => [...todosById.values()], [todosById])
  // Task pela nota-corpo: origem de subtask (chip no card, "From:" no modal).
  const taskByNoteId = useMemo(
    () => new Map(tasks.flatMap((t) => (t.noteId ? [[t.noteId, t] as const] : []))),
    [tasks]
  )
  const todosTemplate = noteTypes.types.find((t) => t.id === TODOS_TYPE_ID)?.template ?? TODOS_DEFAULT_TEMPLATE

  // Nota TODOS nova no caderno, com o template do tipo; devolve o id.
  const createTodosNote = useCallback(
    async (notebookId: string, title: string): Promise<string> => {
      const now = Date.now()
      const note: Note = {
        id: nanoid(),
        notebookId,
        subjectId: null,
        title: title.trim(),
        content: todosTemplate,
        tags: [],
        createdAt: now,
        updatedAt: now,
      }
      if (!(await saveNote(note))) throw new Error('Failed to save note.')
      if (!(await setNoteType(note.id, TODOS_TYPE_ID))) throw new Error('Failed to set note type.')
      setNoteOrder((prev) => {
        const next = [note.id, ...prev]
        saveNoteOrder(next)
        return next
      })
      return note.id
    },
    [saveNote, setNoteType, todosTemplate]
  )

  // Tasks das TODOS em `noteIds` ficam sem TODOS (a task não é apagada).
  const detachTodosChildren = useCallback(
    (noteIds: Set<string>) => {
      const changes = tasks
        .filter((t) => t.parentNoteId !== null && noteIds.has(t.parentNoteId))
        .map((t) => ({ id: t.id, patch: { parentNoteId: null } }))
      return changes.length > 0 ? updateTasks(changes) : Promise.resolve(true)
    },
    [tasks, updateTasks]
  )

  // Tasks vinculadas por TODOS (inclui descartadas: aviso de exclusão/troca de tipo).
  const todosTaskCount = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of tasks) if (t.parentNoteId) map.set(t.parentNoteId, (map.get(t.parentNoteId) ?? 0) + 1)
    return map
  }, [tasks])

  // Quick Notes: caderno singleton de id fixo `inbox` (como o Calendar) que
  // recebe as notas e tasks sem caderno. Criado no boot e, por garantia, antes
  // de receber uma task.
  const ensureInbox = useCallback(async (): Promise<string> => {
    if (!notebooksRef.current.some((nb) => nb.id === INBOX_NOTEBOOK_ID)) {
      const now = Date.now()
      await saveNotebook({ id: INBOX_NOTEBOOK_ID, name: QUICK_NOTES_NAME, createdAt: now, updatedAt: now })
    }
    return INBOX_NOTEBOOK_ID
  }, [saveNotebook])

  // Caderno escolhido no seletor de projeto. Nome novo reaproveita um caderno
  // de mesmo nome; vazio cai no Quick Notes. O Calendar nunca é projeto.
  const resolveProject = useCallback(
    async (choice: ProjectChoice): Promise<string> => {
      if ('notebookId' in choice) {
        const id = choice.notebookId
        return id === CALENDAR_NOTEBOOK_ID || id === INBOX_NOTEBOOK_ID ? ensureInbox() : id
      }
      const name = choice.newName.trim()
      if (!name) return ensureInbox()
      const existing = findNotebookByName(notebooksRef.current, name)
      if (existing) return existing.id
      const nb = await createNotebook(name)
      setNotebookOrder((prev) => {
        const next = [nb.id, ...prev.filter((x) => x !== nb.id)]
        saveOrder('monet:notebook-order', next)
        return next
      })
      return nb.id
    },
    [createNotebook, ensureInbox]
  )

  // Subject "Tasks" do caderno, criado na primeira task (id derivado do
  // caderno: UPSERT idempotente).
  const ensureTasksSubject = useCallback(
    async (notebookId: string): Promise<string> => {
      const id = tasksSubjectId(notebookId)
      const existing = await storage.getSubjects(notebookId)
      if (existing.some((s) => s.id === id)) return id
      const now = Date.now()
      await storage.saveSubject({
        id,
        notebookId,
        name: TASKS_SUBJECT_NAME,
        sortOrder: existing.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1,
        createdAt: now,
        updatedAt: now,
      })
      void refreshSubjects()
      return id
    },
    [refreshSubjects]
  )

  const createTaskNote = useCallback(
    async (notebookId: string, title: string, content = ''): Promise<Note> => {
      const subjectId = await ensureTasksSubject(notebookId)
      const now = Date.now()
      const note: Note = {
        id: nanoid(),
        notebookId,
        subjectId,
        title,
        content,
        tags: [],
        createdAt: now,
        updatedAt: now,
      }
      if (!(await saveNote(note))) throw new Error('Failed to create the task note.')
      return note
    },
    [ensureTasksSubject, saveNote]
  )

  // Recorrente concluída: a ocorrência nova leva uma cópia da nota-corpo, com o
  // checklist desmarcado. Corpo vazio não é copiado (a nota nasce ao abrir).
  copyBodyNoteRef.current = (from, occurrence) => {
    const body = from.noteId ? notesRef.current.find((n) => n.id === from.noteId) : undefined
    if (!body?.content.trim()) return
    void createTaskNote(occurrence.notebookId, occurrence.title, uncheckChecklist(body.content))
      .then((note) => updateTask(occurrence.id, { noteId: note.id }))
      .catch((err) => console.error('failed to copy the body note', err))
  }

  // Falha na criação (caderno, subject ou nota-corpo) vira banner e `[]`.
  const [taskCreateError, setTaskCreateError] = useState<string | null>(null)
  const [structureError, setStructureError] = useState<string | null>(null)
  // Conjunto de erros que a pessoa dispensou no banner (some até mudar).
  const [dismissedBannerKey, setDismissedBannerKey] = useState('')
  const createProjectTasks = useCallback(
    async (
      inputs: Array<{
        title: string
        status?: Task['status']
        dueDate?: string | null
        scheduledDate?: string | null
        important?: boolean
        sourceNoteId?: string | null
        parentNoteId?: string | null
        plannedDay?: string | null
      }>,
      project: ProjectChoice
    ): Promise<Task[]> => {
      const createdNoteIds: string[] = []
      try {
        const notebookId = await resolveProject(project)
        const withNotes = []
        for (const input of inputs) {
          const note = await createTaskNote(notebookId, input.title)
          createdNoteIds.push(note.id)
          withNotes.push({ ...input, notebookId, noteId: note.id })
        }
        const created = await createTasks(withNotes)
        setTaskCreateError(null)
        return created
      } catch (err) {
        console.error('failed to create tasks', err)
        // Nenhuma task foi criada: as notas-corpo já gravadas não ficam órfãs.
        for (const id of createdNoteIds) await removeNote(id)
        setTaskCreateError('Failed to create task.')
        return []
      }
    },
    [resolveProject, createTaskNote, createTasks, removeNote]
  )

  // O título da nota-corpo acompanha o título da task.
  const updateProjectTask = useCallback(
    async (id: string, patch: TaskPatch) => {
      const task = tasksById.get(id)
      await updateTask(id, patch)
      if (patch.title === undefined || !task?.noteId) return
      const note = notesRef.current.find((n) => n.id === task.noteId)
      if (note && note.title !== patch.title) {
        await saveNote({ ...note, title: patch.title, updatedAt: Date.now() })
      }
    },
    [tasksById, updateTask, saveNote]
  )

  // "sistema | título" → vínculo com a TODOS "sistema" do mesmo caderno (criada
  // se não houver; uma por nome no lote) + título, em lote (ação confirmada
  // pelo usuário). O título da nota-corpo acompanha.
  const convertPipeTitles = useCallback(
    async (list: Task[]) => {
      const created = new Map<string, string>()
      const changes: Array<{ id: string; patch: { title: string; parentNoteId: string } }> = []
      try {
        for (const t of list) {
          const split = splitPipeTitle(t.title)
          if (!split) continue
          const wanted = normalizeName(split.prefix)
          const key = `${t.notebookId}\u0000${wanted}`
          let parentNoteId =
            created.get(key) ??
            notesRef.current.find(
              (n) => isTodosNote(n) && n.notebookId === t.notebookId && normalizeName(n.title.trim()) === wanted
            )?.id
          if (!parentNoteId) {
            parentNoteId = await createTodosNote(t.notebookId, split.prefix)
            created.set(key, parentNoteId)
          }
          changes.push({ id: t.id, patch: { title: split.title, parentNoteId } })
        }
      } catch (err) {
        console.error('failed to create TODOS', err)
        setTaskCreateError('Failed to create TODOS note.')
      }
      await updateTasks(changes)
      for (const { id, patch } of changes) {
        const task = list.find((t) => t.id === id)
        const note = task?.noteId ? notesRef.current.find((n) => n.id === task.noteId) : undefined
        if (note && note.title !== patch.title) {
          await saveNote({ ...note, title: patch.title, updatedAt: Date.now() })
        }
      }
    },
    [updateTasks, saveNote, createTodosNote]
  )

  // Leva a task e a nota-corpo (para o subject "Tasks") para outro caderno.
  const relocateTask = useCallback(
    async (task: Task, notebookId: string): Promise<boolean> => {
      const subjectId = await ensureTasksSubject(notebookId)
      const note = task.noteId ? notesRef.current.find((n) => n.id === task.noteId) : undefined
      if (note) {
        const saved = await saveNote({ ...note, notebookId, subjectId, updatedAt: Date.now() })
        if (!saved) return false
      }
      return await updateTask(task.id, { notebookId })
    },
    [ensureTasksSubject, saveNote, updateTask]
  )

  const moveProjectTask = useCallback(
    async (id: string, project: ProjectChoice) => {
      const task = tasksById.get(id)
      if (!task) return
      const notebookId = await resolveProject(project)
      if (notebookId !== task.notebookId) await relocateTask(task, notebookId)
    },
    [tasksById, resolveProject, relocateTask]
  )

  // Antes de excluir/mover um caderno: as tasks dele (com as notas-corpo) vão
  // para outro caderno. Retorna os ids das notas-corpo movidas, que o chamador
  // não deve apagar nem achatar junto com as notas comuns. `ok` = false quando
  // alguma task não pôde ser movida: o chamador NÃO deve excluir/mesclar o caderno.
  const relocateNotebookTasks = useCallback(
    async (fromId: string, toId: string): Promise<{ movedNoteIds: Set<string>; ok: boolean }> => {
      const moving = tasks.filter((t) => t.notebookId === fromId)
      for (const t of moving) {
        if (!(await relocateTask(t, toId))) return { movedNoteIds: new Set(), ok: false }
      }
      return { movedNoteIds: new Set(moving.flatMap((t) => (t.noteId ? [t.noteId] : []))), ok: true }
    },
    [tasks, relocateTask]
  )
  const taskStatuses = useMemo(
    () => new Map(tasks.map((t) => [t.id, t.status])),
    [tasks]
  )

  // Navegação feita pela própria área principal (nota-corpo da task, nota de
  // uma marca ou de uma tag, card do board), que não a fecha (o efeito de
  // navegação abaixo fecharia). Só marca quando a nota ou o caderno mudam,
  // senão o efeito não roda e a marca vazaria para a próxima navegação.
  const keepMainAreaRef = useRef(false)
  const showTaskNote = useCallback(
    (noteId: string | null) => {
      if (noteId === activeId) return
      keepMainAreaRef.current = true
      setActiveId(noteId)
    },
    [activeId]
  )

  // Abre a nota-corpo da task no editor principal. Task sem nota-corpo (nota
  // apagada por fora) ganha uma vazia, para nunca ficar sem corpo.
  const selectTask = useCallback(
    async (task: Task) => {
      if (task.noteId && notesRef.current.some((n) => n.id === task.noteId)) {
        showTaskNote(task.noteId)
        return
      }
      try {
        const note = await createTaskNote(task.notebookId, task.title)
        await updateTask(task.id, { noteId: note.id })
        showTaskNote(note.id)
      } catch (err) {
        console.error('failed to create task note', err)
      }
    },
    [showTaskNote, createTaskNote, updateTask]
  )

  const openTask = useCallback(
    (id: string) => {
      const task = tasksById.get(id)
      if (!task) return
      setTasksFilter(null)
      setTasksSummaryFilter(null)
      setTasksMainView('list')
      setMainArea({ kind: 'tasks' })
      void selectTask(task)
    },
    [tasksById, selectTask, setTasksMainView]
  )

  // Visões que não são List: a task abre num modal com o mesmo editor da
  // nota-corpo, sem trocar de visão. Guarda o id da task do modal.
  const [taskModalId, setTaskModalId] = useState<string | null>(null)
  const openTaskModal = useCallback(
    (task: Task) => {
      setTaskModalId(task.id)
      void selectTask(task)
    },
    [selectTask]
  )

  // Modal da task aberto de dentro de uma nota (sem trocar a nota de trás).
  // Separado de `taskModalId`, que é das visões em quadro.
  const [noteTaskModalId, setNoteTaskModalId] = useState<string | null>(null)
  const openTaskModalInPlace = useCallback(
    (id: string) => {
      if (tasksById.has(id)) setNoteTaskModalId(id)
    },
    [tasksById]
  )

  // "New task…" das Tasks (lista e Week board), com os campos do quick add.
  // TODOS nova (`>Nome` confirmado) nasce no projeto da task.
  const createNewTask = useCallback(
    async (draft: NewTaskDraft): Promise<Task | undefined> => {
      let notebookId: string
      let parentNoteId: string | null = null
      try {
        notebookId = await resolveProject(draft.project)
        if (draft.todos && 'noteId' in draft.todos) parentNoteId = draft.todos.noteId
        else if (draft.todos) parentNoteId = await createTodosNote(notebookId, draft.todos.newTitle)
      } catch (err) {
        console.error('failed to create task', err)
        setTaskCreateError('Failed to create task.')
        return undefined
      }
      const [task] = await createProjectTasks(
        [
          {
            title: draft.title,
            status: draft.status ?? undefined,
            scheduledDate: draft.scheduledDate,
            dueDate: draft.dueDate,
            important: draft.important,
            parentNoteId,
            plannedDay: draft.plannedDay ?? null,
          },
        ],
        { notebookId }
      )
      return task
    },
    [resolveProject, createTodosNote, createProjectTasks]
  )

  // Week/Kanban board ocupa a área da lista e do editor (fora do modo foco).
  const tasksBoardOpen = tasksViewOpen && tasksMainView !== 'list' && !focusMode

  // Saiu do quadro (List, foco, navegação): o modal não volta sozinho depois.
  useEffect(() => {
    if (!tasksBoardOpen) setTaskModalId(null)
  }, [tasksBoardOpen])

  // Boards de tipo de nota ("Show as board" com coluna válida) e o aberto, que
  // ocupa a área inteira como os boards de Tasks (fora do modo foco).
  const boards = useMemo(
    () =>
      noteTypes.types.flatMap((type) => {
        const board = resolveBoard(type, noteTypes.defs)
        return board ? [{ type, board, count: boardNotes(notes, board, type.id).length }] : []
      }),
    [noteTypes.types, noteTypes.defs, notes]
  )
  const noteBoardTypeId = mainArea.kind === 'noteBoard' && !focusMode ? mainArea.typeId : null
  const activeBoard = boards.find((b) => b.type.id === noteBoardTypeId) ?? null
  const noteBoardOpen = activeBoard !== null
  const fullAreaOpen = tasksBoardOpen || noteBoardOpen

  // Logs de tipo de nota ("Show as log") e o aberto, na coluna das notas.
  const logs = useMemo(
    () =>
      noteTypes.types.flatMap((type) => {
        const log = resolveLog(type, noteTypes.defs)
        return log ? [{ type, log, count: logNotes(notes, type.id).length }] : []
      }),
    [noteTypes.types, noteTypes.defs, notes]
  )
  const noteLogTypeId = mainArea.kind === 'noteLog' ? mainArea.typeId : null
  const activeLog = logs.find((l) => l.type.id === noteLogTypeId) ?? null

  // Task aberta pelo Opened today ou pelo Related content: modal sobre a nota
  // atual; nas visões em quadro (o editor já está num modal), a área Tasks.
  const openTaskFromPanel = useCallback(
    (id: string) => (fullAreaOpen ? openTask(id) : openTaskModalInPlace(id)),
    [fullAreaOpen, openTask, openTaskModalInPlace]
  )

  // Tipo apagado, board desligado ou coluna apagada (inclusive por outra
  // janela) com o board aberto: volta para as notas. Igual para o Log (tipo
  // apagado ou Log desligado).
  const noteBoardGone = mainArea.kind === 'noteBoard' && !boards.some((b) => b.type.id === mainArea.typeId)
  const noteLogGone = mainArea.kind === 'noteLog' && !logs.some((l) => l.type.id === mainArea.typeId)
  useEffect(() => {
    if (noteBoardGone || noteLogGone) setMainArea(NOTES_AREA)
  }, [noteBoardGone, noteLogGone])

  // O board de notas e o Month de Tasks na tela (fora do modo foco) recolhem o
  // painel de IA (precisam da largura) e, ao sair, reabrem se estava aberto.
  // Reabrir com a visão aberta é permitido.
  const monthOpen = tasksBoardOpen && tasksMainView === 'month'
  const wideAreaOpen = noteBoardOpen || monthOpen
  const aiOpenRef = useRef(aiOpen)
  aiOpenRef.current = aiOpen
  const aiOpenBeforeBoardRef = useRef(false)
  useEffect(() => {
    if (wideAreaOpen) {
      aiOpenBeforeBoardRef.current = aiOpenRef.current
      setAiOpen(false)
    } else if (aiOpenBeforeBoardRef.current) {
      aiOpenBeforeBoardRef.current = false
      setAiOpen(true)
    }
  }, [wideAreaOpen])

  // Nota de um card aberta num modal sobre o board (o editor da nota ativa) e
  // a ordem dos cards quando ela abriu (Previous/Next do modal).
  const [noteBoardModalId, setNoteBoardModalId] = useState<string | null>(null)
  const [noteBoardOrder, setNoteBoardOrder] = useState<string[]>([])
  useEffect(() => {
    if (!noteBoardOpen) setNoteBoardModalId(null)
  }, [noteBoardOpen])

  const openNoteBoard = useCallback((typeId: string) => {
    setMainArea({ kind: 'noteBoard', typeId })
    setNoteBoardModalId(null)
  }, [])

  const openNoteLog = useCallback((typeId: string) => setMainArea({ kind: 'noteLog', typeId }), [])

  // "Open reading list" do "Add to reading list": o board do tipo Paper, o mesmo
  // da coluna de cadernos. Sem board (o tipo ainda não tem), sem o botão.
  const openReadingList = useMemo(() => {
    const board = boards.find((b) => isPaperType(b.type))
    if (!board) return undefined
    return () => {
      setActiveMode('notebook')
      openNoteBoard(board.type.id)
    }
  }, [boards, openNoteBoard])

  const taskProgress = useMemo(() => taskProgressByNotebook(tasks, today), [tasks, today])
  // Progresso de cada nota TODOS (lista de notas e faixa da nota).
  const todosProgress = useMemo(() => todosProgressByNote(tasks, today), [tasks, today])

  // Progresso do checklist da nota-corpo de cada task (`2/5` nos cards).
  const taskChecklist = useMemo(() => {
    const noteById = new Map(notes.map((n) => [n.id, n]))
    const map = new Map<string, { done: number; total: number }>()
    for (const t of tasks) {
      const note = t.noteId ? noteById.get(t.noteId) : undefined
      const progress = note ? checklistProgress(note.content) : null
      if (progress) map.set(t.id, progress)
    }
    return map
  }, [tasks, notes])

  const handleToggleLinkedTask = useCallback(
    (id: string, checked: boolean) => {
      void updateTask(id, { status: checked ? 'done' : 'todo' })
    },
    [updateTask]
  )

  // Qualquer navegação para nota/caderno (busca, link, Ctrl+N, Calendar) volta
  // para as notas, exceto a feita pela própria área (keepMainAreaRef:
  // showTaskNote, requestMarkAction, handleOpenTaggedNote).
  useEffect(() => {
    if (keepMainAreaRef.current) {
      keepMainAreaRef.current = false
      return
    }
    setMainArea(NOTES_AREA)
  }, [activeId, activeNotebookId])

  // Título da task ⇄ texto do item (checklist com o <task-ref>) nas "casas" da
  // task: a nota de ORIGEM (source_note_id) e a TODOS dela (parent_note_id,
  // onde o "Insert into checklist" põe o item). Cópias coladas em outras notas
  // não sincronizam. Dois efeitos:
  //  - item → task: editar o texto do item renomeia a task;
  //  - task → item (espelho): renomear a task fora do item (modal, lista,
  //    quick add, keep) reescreve o item nas casas.
  // Para um não ecoar o outro: o espelho grava como "visto" o texto que
  // escreveu (o item → task não o lê como edição) e a leitura do item → task
  // mais velha que a gravação do espelho é descartada (snapshot de `notes`
  // anterior ao render); o item → task marca a nota de onde veio o título, e o
  // espelho não reescreve essa nota (o usuário pode estar digitando nela).
  // Chave do "visto" do item → task: nota + task (a task tem até duas casas).
  const seenItemTitlesRef = useRef(new Map<string, string>())
  // Títulos da task vistos pelo espelho.
  const seenTaskTitlesRef = useRef(new Map<string, string>())
  // Título que o item → task gravou e a nota de onde veio.
  const titlesFromItemRef = useRef(new Map<string, { title: string; noteId: string }>())
  // `updatedAt` da última gravação do espelho por nota.
  const mirrorWritesRef = useRef(new Map<string, number>())
  useEffect(() => {
    const timer = setTimeout(() => {
      const seen = seenItemTitlesRef.current
      for (const note of notes) {
        if (!note.content.includes('<task-ref')) continue
        // Snapshot anterior à gravação do espelho: o item ainda tem o texto velho.
        if (note.updatedAt < (mirrorWritesRef.current.get(note.id) ?? 0)) continue
        for (const { id, title } of extractTaskRefTitles(note.content)) {
          const task = tasksById.get(id)
          if (!task || (task.sourceNoteId !== note.id && task.parentNoteId !== note.id)) continue
          const key = `${note.id}\u0000${id}`
          const previous = seen.get(key)
          seen.set(key, title)
          // Task com TODOS: o prefixo "<TODOS> | " do item não volta ao título.
          const prefix = task.parentNoteId ? todosById.get(task.parentNoteId)?.title ?? null : null
          const synced = stripPipePrefix(title, prefix)
          if (previous !== undefined && previous !== title && task.title !== synced) {
            titlesFromItemRef.current.set(id, { title: synced, noteId: note.id })
            void updateProjectTask(id, { title: synced })
          }
        }
      }
    }, 1000)
    return () => clearTimeout(timer)
  }, [notes, tasksById, todosById, updateProjectTask])

  // Espelho (task → item): uma gravação por nota, sobre a base mais nova (a
  // keep e o assistant gravam por fora); item que já mostra o título não é
  // regravado (rewriteTaskRefItemTitle). O saveNote avisa a keep
  // (`calendar-note-updated`) quando a nota é do Calendar.
  useEffect(() => {
    const timer = setTimeout(async () => {
      const seen = seenTaskTitlesRef.current
      const fromItem = titlesFromItemRef.current
      const ids = new Set(tasks.map((t) => t.id))
      for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id)
      const renamedByNote = new Map<string, Task[]>()
      for (const task of tasks) {
        const previous = seen.get(task.id)
        seen.set(task.id, task.title)
        // A 1ª passada só registra: não reescreve o que já estava lá.
        if (previous === undefined || previous === task.title) continue
        // Consumido só quando o título muda: o item → task marca antes de a
        // task nova chegar ao estado.
        const origin = fromItem.get(task.id)
        fromItem.delete(task.id)
        const skip = origin?.title === task.title ? origin.noteId : null
        for (const noteId of new Set([task.sourceNoteId, task.parentNoteId])) {
          if (!noteId || noteId === skip) continue
          const list = renamedByNote.get(noteId) ?? []
          list.push(task)
          renamedByNote.set(noteId, list)
        }
      }
      for (const [noteId, renamed] of renamedByNote) {
        const local = notesRef.current.find((n) => n.id === noteId)
        if (!local || !local.content.includes('<task-ref')) continue
        const stored = await storage.getNote(noteId).catch(() => null)
        const base = stored && stored.updatedAt > local.updatedAt ? stored : local
        let content = base.content
        for (const task of renamed) {
          const prefix = task.parentNoteId ? todosById.get(task.parentNoteId)?.title ?? null : null
          content = rewriteTaskRefItemTitle(content, task.id, task.title, prefix)
        }
        if (content === base.content) continue
        const renamedIds = new Set(renamed.map((t) => t.id))
        for (const { id, title } of extractTaskRefTitles(content)) {
          if (renamedIds.has(id)) seenItemTitlesRef.current.set(`${noteId}\u0000${id}`, title)
        }
        const updatedAt = Date.now()
        mirrorWritesRef.current.set(noteId, updatedAt)
        await saveNote({ ...base, content, updatedAt })
      }
    }, 1000)
    return () => clearTimeout(timer)
  }, [tasks, todosById, saveNote])

  useEffect(() => {
    if (!notebooksLoaded) return
    if (notebooks.some((nb) => nb.id === CALENDAR_NOTEBOOK_ID)) return
    // Cria o Calendar com id fixo. saveNotebook é UPSERT por id (ON CONFLICT),
    // então mesmo que este efeito dispare mais de uma vez nunca gera duplicata.
    const now = Date.now()
    void saveNotebook({
      id: CALENDAR_NOTEBOOK_ID,
      name: 'Calendar',
      createdAt: now,
      updatedAt: now,
    }).then(() => {
      setNotebookOrder((prev) => {
        const next = [CALENDAR_NOTEBOOK_ID, ...prev.filter((x) => x !== CALENDAR_NOTEBOOK_ID)]
        saveOrder('monet:notebook-order', next)
        return next
      })
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebooksLoaded])

  // Bootstrap do Quick Notes. Com a leitura falha não cria (o UPSERT renomearia
  // um caderno existente).
  useEffect(() => {
    if (!notebooksLoaded || notebooksLoadFailed) return
    void ensureInbox()
    // Migração do nome (o antigo "Inbox"), pelo state para o índice de notas
    // reindexar o "Notes — <Caderno>". Um caderno do usuário com o nome
    // reservado vira "Quick Notes (old)".
    const inbox = notebooksRef.current.find((nb) => nb.id === INBOX_NOTEBOOK_ID)
    if (!inbox || inbox.name === QUICK_NOTES_NAME) return
    const clash = notebooksRef.current.find(
      (nb) => nb.id !== INBOX_NOTEBOOK_ID && nb.id !== CALENDAR_NOTEBOOK_ID && isReservedNotebookName(nb.name)
    )
    void (async () => {
      const now = Date.now()
      if (clash) await saveNotebook({ ...clash, name: `${QUICK_NOTES_NAME} (old)`, updatedAt: now })
      await saveNotebook({ ...inbox, name: QUICK_NOTES_NAME, updatedAt: now })
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebooksLoaded])

  const refreshNotebooksWithDocs = useCallback(async () => {
    try {
      const ids = await getNotebooksWithVisibleDocs()
      setNotebooksWithDocs(new Set(ids))
    } catch {
      // non-critical, keep previous state
    }
  }, [])

  useEffect(() => {
    void refreshNotebooksWithDocs()
  }, [refreshNotebooksWithDocs])

  const executedCommandTexts = useMemo(() => {
    const set = new Set<string>()
    for (const r of responses) {
      if (r.status === 'error') continue
      set.add(responseCommandText(r))
    }
    return set
  }, [responses])

  // Ctrl+N: versão atual do handleQuickNote (o listener abaixo é registrado uma vez).
  const quickNoteRef = useRef<() => void>(() => {})
  // Alt+←: versão atual da volta para a nota anterior (definida com a aba Open).
  const previousNoteRef = useRef<() => void>(() => {})
  const activeModeRef = useRef(activeMode)
  activeModeRef.current = activeMode

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+Space: modo foco, só no modo de notas (nos outros não tem efeito).
      if (e.ctrlKey && e.key === ' ') {
        e.preventDefault()
        if (activeModeRef.current === 'notebook') setFocusMode((v) => !v)
      }
      // Ctrl+P: abre e fecha o palette; com outro modal aberto, não abre.
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        const modalOpen = !!document.querySelector('[aria-modal="true"]')
        setSearchPaletteOpen((v) => (v ? false : !modalOpen))
      }
      // Ctrl+1…4: Notebook, Chat, Library e Mincer.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && MODE_KEYS[e.key]) {
        e.preventDefault()
        if (e.repeat || document.querySelector('[aria-modal="true"]')) return
        setActiveMode(MODE_KEYS[e.key])
      }
      // Ctrl+N: nota nova no Quick Notes, de qualquer modo do app. Captura +
      // preventDefault: o editor não trata a tecla e o WebView2 não abre janela.
      // Com um modal aberto, não faz nada.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        e.stopPropagation()
        if (e.repeat || document.querySelector('[aria-modal="true"]')) return
        quickNoteRef.current()
      }
      // Alt+←: volta para a nota anterior (aba Open). preventDefault sempre:
      // no WebView2 a tecla é o "voltar" do navegador.
      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        if (e.repeat || document.querySelector('[aria-modal="true"]')) return
        previousNoteRef.current()
      }
    }
    // `?` (fora de campo de texto) ou Ctrl+/: lista de atalhos. Na fase de
    // bolha e só se ninguém tratou a tecla antes (uma área com o próprio `?`).
    const handleHelpKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      const ctrlSlash = (e.ctrlKey || e.metaKey) && !e.altKey && e.key === '/'
      const question = e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey
      if (!ctrlSlash && !question) return
      if (question && isTypingTarget(e.target)) return
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      setShortcutsOpen(true)
    }
    document.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('keydown', handleHelpKey)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('keydown', handleHelpKey)
    }
  }, [])

  const refreshApiKey = useCallback(async () => {
    const present = await hasOpenRouterKey()
    setHasApiKey(present)
    setApiKeyChecked(true)
    return present
  }, [])

  const refreshModels = useCallback(async () => {
    setModelsLoading(true)
    setModelsError(null)
    try {
      const list = await listOpenRouterModels()
      setModels(list)
      const savedModelId = localStorage.getItem('lastModelId')
      setModelId((current) => {
        if (current && list.some((m) => m.id === current)) return current
        if (savedModelId && list.some((m) => m.id === savedModelId)) return savedModelId
        return list[0]?.id ?? null
      })
    } catch (err) {
      const message =
        err instanceof Error ? err.message : String(err ?? 'failed to load models')
      if (message.includes(OPENROUTER_KEY_MISSING)) {
        setModels([])
        setModelsError(null)
      } else {
        setModels([])
        setModelsError(message)
      }
    } finally {
      setModelsLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const present = await refreshApiKey()
      if (cancelled) return
      if (present) await refreshModels()
    })()
    return () => {
      cancelled = true
    }
  }, [refreshApiKey, refreshModels])

  useEffect(() => {
    async function runUpdateCheck() {
      const pref = getUpdatePreference()
      if (!isCheckDue()) return

      try {
        recordCheck()
        const update = await check()
        if (!update?.available) return

        const mandatory = isMandatory(update.body)
        if (pref === 'never' && !mandatory) return
        if (!mandatory && update.version === getSkippedVersion()) return

        setUpdateDialog({
          update,
          mandatory,
          autoStart: pref === 'auto' && !mandatory,
        })
      } catch {
        // silent failure — no internet or server unavailable
      }
    }

    runUpdateCheck()
  }, [])

  const handleUpdateFound = useCallback((update: Update, mandatory: boolean) => {
    setSettingsOpen(false)
    setUpdateDialog({
      update,
      mandatory,
      autoStart: getUpdatePreference() === 'auto' && !mandatory,
    })
  }, [])

  const handleApiKeyChanged = useCallback(
    (present: boolean) => {
      setHasApiKey(present)
      setApiKeyChecked(true)
      if (present) {
        void refreshModels()
      } else {
        setModels([])
        setModelId(null)
        setModelsError(null)
      }
    },
    [refreshModels]
  )

  useEffect(() => {
    if (modelId) localStorage.setItem('lastModelId', modelId)
  }, [modelId])

  useEffect(() => {
    localStorage.setItem('monet:active-mode', activeMode)
  }, [activeMode])

  const handleSetMode = useCallback((mode: ActiveMode) => {
    setActiveMode((prev) => (prev === mode ? prev : mode))
  }, [])

  useEffect(() => {
    localStorage.setItem('monet:notebook-collapsed', notebookCollapsed ? '1' : '0')
  }, [notebookCollapsed])

  useEffect(() => {
    localStorage.setItem('monet:sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  async function handleRenameNotebook(id: string, name: string) {
    const nb = notebooks.find((n) => n.id === id)
    if (!nb || id === INBOX_NOTEBOOK_ID) return
    if (isReservedNotebookName(name)) {
      setNotice({ message: `${QUICK_NOTES_NAME} is a built-in notebook. Pick another name.` })
      return
    }
    await saveNotebook({ ...nb, name: name.trim() || nb.name, updatedAt: Date.now() })
  }

  // Tags das notas de caderno (variações de caixa/acento juntas, a grafia
  // mais usada), com a contagem: seção "Tags", lista transversal, autocomplete
  // do editor e `tag:` do Ctrl+P.
  const tagSummary = useMemo(() => summarizeTags(notes), [notes])
  const allTags = useMemo(() => tagSummary.map((t) => t.tag), [tagSummary])

  // Marcas de todas as notas de caderno não arquivadas (extração cacheada por
  // nota): lista Marks, contagens da coluna de cadernos e rótulos já usados
  // (os mais usados primeiro), que alimentam o editor e o Ctrl+P.
  const allMarkHits = useMemo(() => collectNoteMarks(notes), [notes])
  const markSummary = useMemo(() => summarizeMarks(allMarkHits.map((h) => h.entry)), [allMarkHits])
  const markLabels = useMemo(() => markSummary.labels.map((l) => l.label), [markSummary])

  // Notas-corpo de task não aparecem na lista (vivem na TasksView).
  const subjectFilteredNotes = useMemo(() => {
    const listed = notes.filter((n) => !isTaskBodyNote(n))
    if (activeNotebookId === null) return listed.filter((n) => n.notebookId !== calendarNotebookId)
    if (activeSubjectId !== null) {
      return listed.filter((n) => n.notebookId === activeNotebookId && n.subjectId === activeSubjectId)
    }
    return listed.filter((n) => n.notebookId === activeNotebookId)
  }, [notes, activeNotebookId, activeSubjectId])

  // Linha Quick Notes da coluna: contagem (sem notas-corpo de task e sem
  // arquivadas) e criação da nota mais antiga (selo de idade).
  const quickNotesStats = useMemo(() => {
    let count = 0
    let oldestAt: number | null = null
    for (const n of notes) {
      if (n.notebookId !== INBOX_NOTEBOOK_ID || isTaskBodyNote(n) || n.archivedAt || isBlankQuickNote(n)) continue
      count++
      if (oldestAt === null || n.createdAt < oldestAt) oldestAt = n.createdAt
    }
    return { count, oldestAt }
  }, [notes])

  const orderedNotebooks = useMemo(
    () => applyOrder(notebooks, notebookOrder),
    [notebooks, notebookOrder]
  )

  // Navegação para nota/caderno usada pelos cards de task (antes do contexto
  // do editor, que expõe `onOpenTodos`).
  const handleNavigateToNote = useCallback(
    (notebookId: string, noteId: string, subjectId?: string | null) => {
      setActiveMode('notebook')
      setActiveNotebookId(notebookId)
      // Nota-corpo de task: o subject "Tasks" não está na coluna para desmarcar.
      setActiveSubjectId(subjectId && subjectId === tasksSubjectId(notebookId) ? null : subjectId ?? null)
      setActiveId(noteId)
      setSearch('')
    },
    []
  )

  const handleNoteLinkNavigation = useCallback(
    (noteId: string) => {
      const note = notes.find((n) => n.id === noteId)
      if (!note || !note.notebookId) return
      handleNavigateToNote(note.notebookId, noteId)
    },
    [notes, handleNavigateToNote]
  )

  // Task pai de uma subtask (chip do card e "From:"): como o clique no card da
  // pai, sem sair da área Tasks (modal nas visões em quadro, editor na List).
  // Fora da área Tasks, abre a nota-corpo dela no caderno.
  const openParentTask = useCallback(
    (parent: Task) => {
      if (tasksBoardOpen) openTaskModal(parent)
      else if (tasksViewOpen) void selectTask(parent)
      else if (parent.noteId) handleNoteLinkNavigation(parent.noteId)
    },
    [tasksBoardOpen, tasksViewOpen, openTaskModal, selectTask, handleNoteLinkNavigation]
  )

  // ↗ de uma task dentro do modal do quadro: troca a task do modal em vez de
  // mandar para a List (o `openTask` troca a visão e a grava como lembrada).
  const openTaskInBoardModal = useCallback(
    (id: string) => {
      const task = tasksById.get(id)
      if (task) openTaskModal(task)
    },
    [tasksById, openTaskModal]
  )

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeId) ?? null,
    [notes, activeId]
  )
  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote
  // Booleano (e não a nota): o contexto dos cards não muda a cada tecla.
  const activeNoteIsTodos = !!activeNote && isTodosNote(activeNote)

  // Abertura automática (a 1ª nota ao escolher um caderno ou subject): a nota
  // só entra na aba Open depois de 3 s na tela ou de um clique/tecla no
  // editor principal. A nota "de passagem" a caminho de outra não suja a
  // lista nem o Alt+←.
  const [autoOpenedId, setAutoOpenedId] = useState<string | null>(null)
  const autoOpenNote = useCallback((noteId: string | null) => {
    setAutoOpenedId(noteId)
    setActiveId(noteId)
  }, [])
  useEffect(() => {
    if (!autoOpenedId) return
    if (autoOpenedId !== activeId) {
      setAutoOpenedId(null)
      return
    }
    const settle = () => setAutoOpenedId(null)
    const timer = window.setTimeout(settle, 3000)
    // Atalho (Ctrl/Alt/Meta) ou modificador sozinho não é interação com a
    // nota: o Ctrl+P a caminho de outra nota não a registra.
    const onInput = (e: Event) => {
      if (
        e instanceof KeyboardEvent &&
        (e.ctrlKey || e.altKey || e.metaKey || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
      ) {
        return
      }
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('[data-note-editor]') && !target.closest('[data-side-note]')) settle()
    }
    document.addEventListener('pointerdown', onInput, true)
    document.addEventListener('keydown', onInput, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', onInput, true)
      document.removeEventListener('keydown', onInput, true)
    }
  }, [autoOpenedId, activeId])

  // Aba Open: notas e tasks abertas hoje, a mais recente primeiro. Ficam fora
  // a nota-corpo de task (entra como a task), a Quick Note em branco, a nota
  // sem caderno e a nota ou task apagada.
  const {
    entries: openEntries,
    record: recordOpen,
    remove: removeOpen,
    clear: clearOpen,
    canUndoClear: canUndoClearOpen,
    undoClear: undoClearOpen,
  } = useOpenNotes(
    activeNote && !isTaskBodyNote(activeNote) && activeNote.id !== autoOpenedId ? activeNote.id : null,
    today,
  )
  const openCards = useMemo<OpenCard[]>(() => {
    const byId = new Map(notes.map((n) => [n.id, n]))
    const notebookNameOf = (id: string | null) => notebooks.find((nb) => nb.id === id)?.name ?? ''
    return openEntries.flatMap((entry): OpenCard[] => {
      if (entry.kind === 'task') {
        const task = tasksById.get(entry.id)
        if (!task) return []
        return [{ kind: 'task', task, notebookName: notebookNameOf(task.notebookId), openedAt: entry.openedAt }]
      }
      const note = byId.get(entry.id)
      if (!note || !note.notebookId || isTaskBodyNote(note) || isBlankQuickNote(note)) return []
      const type = note.typeId ? noteTypes.types.find((t) => t.id === note.typeId) : undefined
      return [{ kind: 'note', note, notebookName: notebookNameOf(note.notebookId), type, openedAt: entry.openedAt }]
    })
  }, [openEntries, notes, notebooks, noteTypes.types, tasksById])
  // "Recent" do Ctrl+P: notas abertas hoje, na ordem de abertura.
  const recentOpenedNoteIds = useMemo(
    () => openEntries.filter((e) => e.kind === 'note').map((e) => e.id),
    [openEntries]
  )

  // Alt+←: a última nota aberta antes da atual (só notas).
  previousNoteRef.current = () => {
    if (activeMode !== 'notebook') return
    const previous = openCards.find((c) => c.kind === 'note' && c.note.id !== activeId)
    if (previous?.kind === 'note') handleNoteLinkNavigation(previous.note.id)
  }

  // Retoma caderno, subject e nota da última sessão, depois do 1º load, se
  // ainda existirem (nota apagada, arquivada ou de outro caderno não abre).
  // Sem posição salva, a 1ª nota do Opened today. Se a pessoa já navegou
  // (atalho, keep), nada muda.
  const locationRestoredRef = useRef(false)
  useEffect(() => {
    if (locationRestoredRef.current || !notesLoaded || !notebooksLoaded) return
    locationRestoredRef.current = true
    if (activeNotebookId !== null || activeId !== null) return
    const openable = (n: Note | undefined): n is Note => !!n && !n.archivedAt && !isTaskBodyNote(n)
    const saved = readLastLocation()
    if (saved) {
      if (saved.notebookId !== null && !notebooks.some((nb) => nb.id === saved.notebookId)) return
      const note = notes.find((n) => n.id === saved.noteId)
      const noteOk = openable(note) && (saved.notebookId === null || note.notebookId === saved.notebookId)
      // O Calendar sem nota abre pelo fluxo do dia (clique no caderno), não aqui.
      if (saved.notebookId === CALENDAR_NOTEBOOK_ID && !noteOk) return
      const subjectOk =
        saved.notebookId !== null &&
        saved.subjectId !== null &&
        (noteOk ? note.subjectId === saved.subjectId : notes.some((n) => n.subjectId === saved.subjectId))
      setActiveNotebookId(saved.notebookId)
      setActiveSubjectId(subjectOk ? saved.subjectId : null)
      if (noteOk) autoOpenNote(note.id)
      return
    }
    const byId = new Map(notes.map((n) => [n.id, n]))
    const first = openEntries
      .map((e) => (e.kind === 'note' ? byId.get(e.id) : undefined))
      .find((n): n is Note => openable(n) && !!n.notebookId)
    if (!first) return
    setActiveNotebookId(first.notebookId)
    setActiveSubjectId(null)
    autoOpenNote(first.id)
  // Só no 1º load: depois, a navegação é da pessoa.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notesLoaded, notebooksLoaded])

  useEffect(() => {
    if (!locationRestoredRef.current) return
    try {
      const location: LastLocation = { notebookId: activeNotebookId, subjectId: activeSubjectId, noteId: activeId }
      localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify(location))
    } catch {
      /* sem storage: a posição vale só nesta sessão */
    }
  }, [activeNotebookId, activeSubjectId, activeId])

  // O campo da Toolbar filtra a lista atual: trocar de caderno limpa o filtro.
  useEffect(() => {
    setSearch('')
  }, [activeNotebookId])

  // Nota lateral da aba Open: a segunda nota aberta, editável ao lado da
  // principal. Apagada por fora, a lateral volta para a lista.
  const [sideNoteId, setSideNoteId] = useState<string | null>(null)
  const sideNote = useMemo(
    () => (sideNoteId ? notes.find((n) => n.id === sideNoteId) ?? null : null),
    [notes, sideNoteId]
  )
  const sideNoteIsTodos = !!sideNote && isTodosNote(sideNote)
  const sideNoteResponses = useNoteResponses(sideNote?.id ?? null)
  // A nota aberta na lateral também entra na aba Open (reabre depois de
  // fechar a lateral).
  useEffect(() => {
    if (sideNoteId) recordOpen('note', sideNoteId)
  }, [sideNoteId, recordOpen])

  // A mesma nota nunca fica nos dois lados: quando a principal vira a nota da
  // lateral (card, Alt+←, lista, link), a lateral fica com a principal
  // anterior. Nota-corpo de task não vai para a lateral (o título dela é o da
  // task): a lateral fecha.
  const prevActiveIdRef = useRef(activeId)
  useEffect(() => {
    const prev = prevActiveIdRef.current
    prevActiveIdRef.current = activeId
    if (!activeId || activeId !== sideNoteId) return
    const prevNote = prev && prev !== activeId ? notesRef.current.find((n) => n.id === prev) : undefined
    setSideNoteId(prevNote && !isTaskBodyNote(prevNote) ? prevNote.id : null)
  }, [activeId, sideNoteId])

  // Abre na lateral (cards, Alt+Enter no Ctrl+P, links da própria lateral) e
  // mostra a aba Open. Devolve false quando a nota não vai para a lateral (a
  // principal, nota-corpo de task, fora do modo Notebook): quem chamou abre na
  // principal. `focusMain`: o foco volta ao cursor da principal, para seguir
  // escrevendo enquanto consulta a lateral.
  const openNoteOnSide = useCallback(
    (noteId: string, { focusMain = false } = {}) => {
      const note = notesRef.current.find((n) => n.id === noteId)
      if (activeMode !== 'notebook' || !activeId || noteId === activeId || !note?.notebookId || isTaskBodyNote(note)) {
        return false
      }
      setSideNoteId(noteId)
      setRightTab('open')
      setFocusMode(false)
      setAiOpen(true)
      const main = notesEditorRef.current
      if (focusMain && main && !main.isDestroyed) main.commands.focus(null, { scrollIntoView: false })
      return true
    },
    [activeMode, activeId, setRightTab]
  )
  const openNoteOnSideFromList = useCallback(
    (noteId: string) => void openNoteOnSide(noteId, { focusMain: true }),
    [openNoteOnSide]
  )
  // Link na nota lateral navega dentro da lateral; a principal só muda por
  // "Swap with main" (ou quando o link aponta para uma nota que não vai para
  // a lateral).
  const navigateFromSideNote = useCallback(
    (noteId: string) => {
      if (!openNoteOnSide(noteId)) handleNoteLinkNavigation(noteId)
    },
    [openNoteOnSide, handleNoteLinkNavigation]
  )

  // Grava a nota lateral sobre a base da memória (não da render).
  const updateSideNote = useCallback(
    (patch: Partial<Note>) => {
      const current = sideNoteId ? notesRef.current.find((n) => n.id === sideNoteId) : undefined
      if (current) void saveNote({ ...current, ...patch, updatedAt: Date.now() })
    },
    [sideNoteId, saveNote]
  )

  // Card do board: a nota vira a ativa e abre no modal; o board fica (a
  // navegação é dele). `order`: os cards na ordem visível ao abrir (Previous/
  // Next); ausente = mantém a ordem atual (navegação dentro do modal).
  function openBoardNote(note: Note, order?: string[]) {
    if (!note.notebookId) return
    if (note.id !== activeId || note.notebookId !== activeNotebookId) keepMainAreaRef.current = true
    handleNavigateToNote(note.notebookId, note.id, note.subjectId)
    setNoteBoardModalId(note.id)
    if (order) setNoteBoardOrder(order)
  }

  // Previous/Next do modal na ordem guardada, pulando as notas que saíram do
  // board (apagadas, arquivadas, de outro tipo). A nota reclassificada no
  // modal continua no lugar em que estava, mesmo se saiu do board.
  const boardModalNav = useMemo(() => {
    if (!activeBoard || noteBoardModalId === null) return null
    const onBoard = new Map(
      boardNotes(notes, activeBoard.board, activeBoard.type.id).map((n) => [n.id, n] as const)
    )
    const ids = noteBoardOrder.filter((id) => id === noteBoardModalId || onBoard.has(id))
    const index = ids.indexOf(noteBoardModalId)
    const at = (i: number) => (index >= 0 ? onBoard.get(ids[i]) : undefined)
    return { position: index >= 0 ? index : null, total: ids.length, prev: at(index - 1), next: at(index + 1) }
  }, [activeBoard, noteBoardModalId, noteBoardOrder, notes])
  const boardPrevNote = boardModalNav?.prev
  const boardNextNote = boardModalNav?.next

  // "Open in notebook" do card: sai do board para a nota no caderno.
  function openBoardNoteInNotebook(note: Note) {
    if (!note.notebookId) return
    setNoteBoardModalId(null)
    setMainArea(NOTES_AREA)
    handleNavigateToNote(note.notebookId, note.id, note.subjectId)
  }

  // Task e nota-corpo do modal aberto de dentro de uma nota (R4). A nota-corpo
  // apagada por fora vira `undefined`: o modal cai no caso "sem nota-corpo".
  const noteTaskModalTask = noteTaskModalId ? tasksById.get(noteTaskModalId) : undefined
  const noteTaskModalNote = noteTaskModalTask?.noteId
    ? notes.find((n) => n.id === noteTaskModalTask.noteId)
    : undefined

  // Grava a nota-corpo do modal sobre a base da memória (não da render).
  const updateModalNote = useCallback(
    (patch: Partial<Note>) => {
      const task = noteTaskModalTask
      const current = task?.noteId ? notesRef.current.find((n) => n.id === task.noteId) : undefined
      if (current) void saveNote({ ...current, ...patch, updatedAt: Date.now() })
    },
    [noteTaskModalTask, saveNote]
  )
  const addBodyNoteToModalTask = useCallback(async () => {
    const task = noteTaskModalTask
    // `noteTaskModalNote` (e não `task.noteId`): a nota-corpo apagada por fora
    // deixa o id velho na task, e o "Add body note" precisa recriá-la.
    if (!task || noteTaskModalNote) return
    try {
      const note = await createTaskNote(task.notebookId, task.title)
      await updateTask(task.id, { noteId: note.id })
    } catch (err) {
      console.error('failed to create task body note', err)
    }
  }, [noteTaskModalTask, noteTaskModalNote, createTaskNote, updateTask])
  // Provider do corpo do modal: sem `onOpenTask`/`onOpenTaskModal` (nada
  // navega atrás do modal).
  const modalTasksContext = useMemo(
    () => ({
      tasksById,
      todayKey: today,
      checklist: taskChecklist,
      statuses: statusRegistry,
      metadataDefs: metadata.defs,
      todosTitle: (noteId: string) => todosById.get(noteId)?.title,
      currentNoteId: noteTaskModalNote?.id ?? null,
      onSetStatus: (id: string, status: string) => void updateTask(id, { status }),
      onToggleTask: handleToggleLinkedTask,
    }),
    [
      tasksById,
      today,
      taskChecklist,
      statusRegistry,
      metadata.defs,
      todosById,
      noteTaskModalNote?.id,
      updateTask,
      handleToggleLinkedTask,
    ]
  )

  const tasksContextValue = useMemo(
    () => ({
      tasksById,
      todayKey: today,
      onOpenTask: tasksBoardOpen ? openTaskInBoardModal : openTask,
      notebooks: orderedNotebooks,
      onToggleTask: handleToggleLinkedTask,
      checklist: taskChecklist,
      statuses: statusRegistry,
      onSetStatus: (id: string, status: string) => {
        void updateTask(id, { status })
      },
      metadataDefs: metadata.defs,
      todosTitle: (noteId: string) => todosById.get(noteId)?.title,
      currentNoteId: activeId,
      onUpdateTask: (id: string, patch: TaskPatch) => void updateTask(id, patch),
      onMoveTask: (id: string, project: ProjectChoice) => void moveProjectTask(id, project),
      todosOptions,
      onOpenTodos: handleNoteLinkNavigation,
      onCreateTodos: createTodosNote,
      onManageMetadata: (focusId?: string) => setMetadataManager({ focusId: focusId ?? null }),
      currentNoteIsTodos: activeNoteIsTodos,
      // Shift+click no ↗ da task: modal sem trocar a nota, em qualquer nota.
      // Nas visões em quadro o editor já está num modal: fica o clique simples.
      onOpenTaskModal: fullAreaOpen ? undefined : openTaskModalInPlace,
    }),
    [
      tasksById,
      today,
      openTask,
      openTaskInBoardModal,
      tasksBoardOpen,
      orderedNotebooks,
      handleToggleLinkedTask,
      taskChecklist,
      statusRegistry,
      updateTask,
      metadata.defs,
      todosById,
      activeId,
      activeNoteIsTodos,
      fullAreaOpen,
      moveProjectTask,
      todosOptions,
      handleNoteLinkNavigation,
      createTodosNote,
      openTaskModalInPlace,
    ]
  )
  // Editor da nota lateral: a "nota atual" dos cards de task é a lateral, e
  // abrir a TODOS a partir dela navega na lateral (como os links).
  const sideTasksContextValue = useMemo(
    () => ({
      ...tasksContextValue,
      currentNoteId: sideNoteId,
      currentNoteIsTodos: sideNoteIsTodos,
      onOpenTodos: navigateFromSideNote,
    }),
    [tasksContextValue, sideNoteId, sideNoteIsTodos, navigateFromSideNote]
  )

  // Filtro por tipo da lista de notas (N4): opções = tipos presentes nas notas
  // listadas; tipo que some da lista volta a "All".
  const [noteTypeFilter, setNoteTypeFilter] = useState<string | null>(null)
  const typeFilterOptions = useMemo(() => {
    const present = new Set(subjectFilteredNotes.map((n) => n.typeId).filter(Boolean))
    return noteTypes.types.filter((t) => present.has(t.id))
  }, [subjectFilteredNotes, noteTypes.types])
  const activeTypeFilter = typeFilterOptions.some((t) => t.id === noteTypeFilter) ? noteTypeFilter : null

  // Ordem da lista de notas (global): fora de 'manual', a lista não arrasta.
  const [noteSort, setNoteSortState] = useState<NoteSort>(loadNoteSort)
  const setNoteSort = useCallback((sort: NoteSort) => {
    setNoteSortState(sort)
    saveNoteSort(sort)
  }, [])

  // Agrupamento da lista por tipo (global), montado na Sidebar sobre a ordem acima.
  const [groupByType, setGroupByTypeState] = useState(loadGroupByType)
  const setGroupByType = useCallback((on: boolean) => {
    setGroupByTypeState(on)
    saveGroupByType(on)
  }, [])

  // Arquivadas ficam fora da lista (rodapé "Archived · N" da Sidebar).
  const visibleNotes = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = subjectFilteredNotes.filter((n) => {
      if (n.archivedAt) return false
      if (activeTypeFilter && n.typeId !== activeTypeFilter) return false
      if (!q) return true
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
    return sortNotes(applyOrder(filtered, noteOrder), noteSort)
  }, [subjectFilteredNotes, search, activeTypeFilter, noteOrder, noteSort])

  // Arquivadas do caderno/subject atual, da mais recente para a mais antiga.
  const archivedNotes = useMemo(
    () =>
      subjectFilteredNotes
        .filter((n) => !!n.archivedAt)
        .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
    [subjectFilteredNotes]
  )

  // Task cuja nota-corpo está aberta no editor (null = nota comum).
  const activeTask = useMemo(
    () => (activeId ? tasks.find((t) => t.noteId === activeId) ?? null : null),
    [tasks, activeId]
  )

  // Origem da task para o modal: `sourceTitle` (botão "From:") é o título da task
  // pai ou da nota; `originName` (cabeçalho) só existe em subtask.
  const sourceLabels = (task: Task | null): { sourceTitle?: string; originName?: string } => {
    if (!task?.sourceNoteId) return {}
    const parent = parentTaskOf(task, taskByNoteId)
    if (parent) return { sourceTitle: taskTitleLabel(parent), originName: taskTitleLabel(parent) }
    const note = notes.find((n) => n.id === task.sourceNoteId)
    return note ? { sourceTitle: note.title.trim() || 'Untitled' } : {}
  }
  const activeSource = sourceLabels(activeTask)
  const modalSource = sourceLabels(noteTaskModalTask ?? null)

  // Toda abertura de task entra no Opened today: nota-corpo no editor (lista do
  // caderno, área Tasks, Ctrl+P, quadros) ou modal aberto de dentro de uma nota.
  const openedTaskId = activeTask && activeTask.noteId !== autoOpenedId ? activeTask.id : null
  useEffect(() => {
    if (openedTaskId) recordOpen('task', openedTaskId)
  }, [openedTaskId, recordOpen])
  useEffect(() => {
    if (noteTaskModalId) recordOpen('task', noteTaskModalId)
  }, [noteTaskModalId, recordOpen])

  // Clear all do Opened today: fica o item aberto no clique, a task (modal ou
  // nota-corpo no editor) ou, sem task, a nota ativa. Sem outro card na lista,
  // o botão some.
  const openTaskId = noteTaskModalId ?? activeTask?.id ?? null
  const openKeep = openTaskId
    ? { kind: 'task' as const, id: openTaskId }
    : activeId
      ? { kind: 'note' as const, id: activeId }
      : null
  const canClearOpen = openCards.some(
    (c) => c.kind !== openKeep?.kind || (c.kind === 'task' ? c.task.id : c.note.id) !== openKeep.id
  )

  // Tipo da nota aberta: só nota de caderno (D4); id órfão = sem tipo.
  const canTypeActive = !!activeNote && !activeTask && canHaveType(activeNote)
  const activeNoteType =
    canTypeActive && activeNote?.typeId
      ? noteTypes.types.find((t) => t.id === activeNote.typeId) ?? null
      : null
  const activeArchived = !!activeNote?.archivedAt

  // TODOS aberta: tasks vinculadas sem pill no conteúdo ("Linked outside this
  // checklist").
  const todosOutside = useMemo(() => {
    if (!activeNote || !isTodosNote(activeNote)) return []
    const present = taskRefIds(activeNote.content)
    return tasks.filter((t) => t.parentNoteId === activeNote.id && !present.has(t.id))
  }, [tasks, activeNote])

  // "Insert into checklist": item no fim da nota (no último checklist, se o
  // documento termina num), marcado se a task está concluída. Só por clique.
  const handleInsertTodosTask = useCallback((task: Task) => {
    const editor = notesEditorRef.current
    if (!editor || editor.isDestroyed || !editor.isEditable) return
    const item = {
      type: 'taskItem',
      attrs: { checked: isDone(task) },
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: `${task.title.trim() || 'Untitled'} ` },
            { type: 'taskRef', attrs: { id: task.id } },
          ],
        },
      ],
    }
    const { doc } = editor.state
    if (doc.lastChild?.type.name === 'taskList') {
      editor.chain().insertContentAt(doc.content.size - 1, item).run()
    } else {
      editor.chain().insertContentAt(doc.content.size, { type: 'taskList', content: [item] }).run()
    }
  }, [])

  // Apaga as tasks e as notas-corpo. Se a task aberta no editor está entre
  // elas, a nota fecha antes.
  const deleteProjectTasks = useCallback(
    async (ids: string[]) => {
      const list = ids.map((id) => tasksById.get(id)).filter((t): t is Task => !!t)
      if (activeTask && ids.includes(activeTask.id)) {
        if (tasksViewOpen) showTaskNote(null)
        else setActiveId(null)
      }
      await deleteTasks(ids)
      for (const task of list) {
        if (task.noteId) await removeNote(task.noteId)
      }
    },
    [tasksById, activeTask, tasksViewOpen, showTaskNote, deleteTasks, removeNote]
  )

  // Dia da nota diária do Calendar aberta (bloco "Due today").
  const activeCalendarDay = useMemo(() => {
    if (!activeNote || activeNote.notebookId !== CALENDAR_NOTEBOOK_ID) return null
    const d = parseCalendarTitle(activeNote.title)
    return d ? toDateKey(d.getFullYear(), d.getMonth(), d.getDate()) : null
  }, [activeNote])

  // ─── Sincronização com a janela keep (Ctrl+K) ────────────────────────────
  // Ao ganhar foco com uma nota diária do Calendar ativa, relê as notas do
  // banco: a keep pode ter editado a nota de hoje enquanto a main estava em
  // segundo plano (last-write-wins, recarga no ponto de troca de contexto).
  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (!focused) return
        const current = activeNoteRef.current
        if (!current) return
        if (current.notebookId !== CALENDAR_NOTEBOOK_ID) return
        if (!parseCalendarTitle(current.title)) return
        void refreshNotes().catch((err) =>
          console.error('refresh on focus failed', err)
        )
      })
      .then((fn) => {
        if (cancelled) fn()
        else unlisten = fn
      })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [refreshNotes])

  // A keep avisa ao perder o foco, depois da última gravação: o foco da main
  // pode chegar antes dela (ou nem chegar, com outra nota aberta e a nota do
  // dia só nos cards/calendário). As tasks já se sincronizam por
  // `tasks-changed`.
  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    void listen('keep-notes-saved', () => {
      void refreshNotes().catch((err) => console.error('refresh after keep failed', err))
    }).then((fn) => {
      if (cancelled) fn()
      else unlisten = fn
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [refreshNotes])

  // Cards do calendário da keep: abre a nota ou a task clicada. A nota é
  // buscada na lista recém-lida do banco (pode ter sido criada pela keep).
  // Marca citada no chat da janela assistant: a main aparece e abre a nota na
  // marca (handleOpenMark, atribuído mais abaixo).
  const openTaskRef = useRef(openTask)
  openTaskRef.current = openTask
  const openMarkRef = useRef<(text: string) => void>(() => {})
  // "Settings" da janela assistant: o mesmo caminho do App (handleOpenSettings,
  // atribuído mais abaixo), que respeita o onboarding.
  const openSettingsRef = useRef<() => void>(() => {})
  // "Open in Library" de um artigo: a Library remonta (key) e lê o livro pedido,
  // mesmo quando o modo já é "library". Também vem da janela assistant.
  const [libraryNonce, setLibraryNonce] = useState(0)
  const openBookInLibrary = useCallback((bookId: string) => {
    requestOpenBook(bookId)
    setLibraryNonce((n) => n + 1)
    setActiveMode('library')
  }, [])
  const openBookInLibraryRef = useRef(openBookInLibrary)
  openBookInLibraryRef.current = openBookInLibrary
  // Vídeos a caminho do Library (fila do Mincer): o aviso de pronto vale em
  // qualquer modo, e nada abre sozinho.
  const videoStudy = useVideoStudy(mincerJob.revision, (book) =>
    setNotice({
      message: `Ready to study: ${book.title}`,
      action: { label: 'Open', onClick: () => openBookInLibrary(book.id) },
    })
  )
  useEffect(() => {
    let cancelled = false
    const unlisteners: Array<() => void> = []
    const track = (p: Promise<() => void>) =>
      void p.then((fn) => {
        if (cancelled) fn()
        else unlisteners.push(fn)
      })
    track(
      listen<string>('open-note', (event) => {
        void (async () => {
          try {
            const fresh = await refreshNotes()
            const note = fresh.find((n) => n.id === event.payload)
            if (!note) return
            setMainArea(NOTES_AREA)
            setActiveMode('notebook')
            setActiveSubjectId(null)
            if (note.notebookId) setActiveNotebookId(note.notebookId)
            setActiveId(note.id)
          } catch (err) {
            console.error('open-note failed', err)
          }
        })()
      })
    )
    track(listen<string>('open-task', (event) => openTaskRef.current(event.payload)))
    track(
      listen<string>('assistant-open-mark', (event) => {
        if (typeof event.payload !== 'string') return
        const main = getCurrentWindow()
        void main.unminimize().then(() => main.show()).then(() => main.setFocus()).catch(() => {})
        openMarkRef.current(event.payload)
      })
    )
    // Livro de um artigo aberto na janela assistant: a main aparece na Library.
    track(
      listen<string>('assistant-open-book', (event) => {
        if (typeof event.payload !== 'string') return
        const main = getCurrentWindow()
        void main.unminimize().then(() => main.show()).then(() => main.setFocus()).catch(() => {})
        openBookInLibraryRef.current(event.payload)
      })
    )
    // "Settings" da janela assistant: a main aparece com o Settings aberto.
    track(
      listen('assistant-open-settings', () => {
        const main = getCurrentWindow()
        void main.unminimize().then(() => main.show()).then(() => main.setFocus()).catch(() => {})
        openSettingsRef.current()
      })
    )
    return () => {
      cancelled = true
      unlisteners.forEach((fn) => fn())
    }
  }, [refreshNotes])

  // ─── Lembretes ───────────────────────────────────────────────────────────
  // Estado "disparado" da nota diária ativa, para o Editor riscar os chips.
  const [firedReminderIds, setFiredReminderIds] = useState<Set<string>>(new Set())
  const activeIsDailyNote =
    activeNote?.notebookId === CALENDAR_NOTEBOOK_ID &&
    !!parseCalendarTitle(activeNote?.title ?? '')

  useEffect(() => {
    if (!activeId || !activeIsDailyNote) {
      setFiredReminderIds(new Set())
      return
    }
    let cancelled = false
    storage
      .getFiredReminderIds(activeId)
      .then((ids) => {
        if (!cancelled) setFiredReminderIds(new Set(ids))
      })
      .catch((err) => console.error('failed to load fired reminders', err))
    return () => {
      cancelled = true
    }
  }, [activeId, activeIsDailyNote])

  const handleRemindersFired = useCallback((noteId: string, ids: string[]) => {
    if (activeNoteRef.current?.id !== noteId) return
    setFiredReminderIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.add(id)
      return next
    })
  }, [])

  // Scheduler (tick de 30s) — roda somente nesta janela (main).
  useReminders(notes, handleRemindersFired, tasks)

  const remindersContextValue = useMemo(
    () => ({ firedIds: firedReminderIds }),
    [firedReminderIds]
  )

  const handleExport = useCallback(async () => {
    if (!activeNote) return
    const expanded = expandEmbedBlocks(activeNote.content, responses)
    const content = stripRelatedTermTags(stripCommandLines(expanded)).replace(COLWIDTHS_RE, '')
    const defaultName = activeNote.title.trim()
      ? `${activeNote.title.trim()}.md`
      : 'untitled-note.md'
    try {
      const saved = await invoke<boolean>('export_markdown', { defaultName, content })
      if (saved) {
        if (exportTimerRef.current) clearTimeout(exportTimerRef.current)
        setExportSuccess(true)
        exportTimerRef.current = setTimeout(() => setExportSuccess(false), 2000)
      }
    } catch (err) {
      console.error('export failed:', err)
    }
  }, [activeNote, responses])

  const isNoteArchived = useCallback(
    (noteId: string) => !!notes.find((n) => n.id === noteId)?.archivedAt,
    [notes]
  )
  const resolveNoteContent = useCallback(
    (noteId: string) => notes.find((n) => n.id === noteId)?.content,
    [notes]
  )
  // Resolvedores dos pontos que geram texto para a IA: nota de caderno com a
  // indexação de IA desligada conta como inexistente (só as referências — a
  // nota aberta e a seleção do NotesChat seguem como hoje).
  // Subject, tipo, propriedades e tags da nota aberta, para o contexto do chat
  // das Anotações (dizem ao modelo onde a nota está e o que ela é).
  const describeNoteForAi = useCallback(
    (note: Note): NoteMetaForAi => ({
      subject: note.subjectId ? effectiveSubjects.find((s) => s.id === note.subjectId)?.name ?? null : null,
      type: note.typeId ? noteTypes.types.find((t) => t.id === note.typeId)?.name ?? null : null,
      properties: propertiesForAi(note, noteTypes.defs),
      tags: note.tags ?? [],
    }),
    [effectiveSubjects, noteTypes.types, noteTypes.defs]
  )
  const resolveAiNoteTitle = useCallback(
    (noteId: string) => {
      const note = notes.find((n) => n.id === noteId)
      if (!note) return undefined
      if (note.notebookId && disabledNotebookIds.has(note.notebookId)) return undefined
      return note.title
    },
    [notes, disabledNotebookIds]
  )
  const resolveAiNoteContent = useCallback(
    (noteId: string) => {
      const note = notes.find((n) => n.id === noteId)
      if (!note) return undefined
      if (note.notebookId && disabledNotebookIds.has(note.notebookId)) return undefined
      return note.content
    },
    [notes, disabledNotebookIds]
  )

  const handleCommand = useCallback(
    async ({ cmd, query, commandId }: CommandExecutionRequest) => {
      if (!activeId) return false
      // Sem agente (inclui o `/tasks`, local): não é com a IA.
      const agent = findAgent(cmd)
      if (!agent) return false
      const def = agent.command
      const policy = agent.context
      if (def.calendarOnly && activeNote?.notebookId !== CALENDAR_NOTEBOOK_ID) {
        return false
      }
      if (def.takesQuery && !def.optionalQuery && query.trim().length === 0) {
        return false
      }
      // O card nasce no Enter, com a etapa do preparo, sem trocar a aba da
      // coluna direita; os erros do preparo viram esse mesmo card (commandId).
      // Comando sem query: o card (do preparo, de erro ou a resposta) guarda ''.
      const cardQuery = def.takesQuery ? query : ''
      prepare({ noteId: activeId, command: cmd, query: cardQuery, commandId, statusText: 'Preparing…' })
      const present = await hasOpenRouterKey()
      setHasApiKey(present)
      setApiKeyChecked(true)
      if (!present) {
        addErrorCard(
          activeId,
          cmd,
          cardQuery,
          'API key not configured. Add your OpenRouter key in Settings to start requests.',
          commandId
        )
        return true
      }
      if (!modelId || models.length === 0) {
        addErrorCard(
          activeId,
          cmd,
          cardQuery,
          'No model available to select. Check your OpenRouter account.',
          commandId
        )
        return true
      }
      if (policy.web === 'required' || policy.web === 'since') {
        if (!(await hasTavilyKey())) {
          addErrorCard(
            activeId,
            cmd,
            cardQuery,
            'Web search not configured. Add your Tavily key in Settings > Web Search to use this command.',
            commandId
          )
          return true
        }
      }

      // Data de hoje montada a cada comando (o app fica aberto de um dia para
      // o outro); numa nota do Calendar, também a data dela.
      const todayKey = toIsoDate(new Date())
      const anchor = activeNote ? parseCalendarTitle(activeNote.title) : null
      const calendarDate = activeNote?.notebookId === CALENDAR_NOTEBOOK_ID ? anchor : null
      const calendarKey = calendarDate ? toIsoDate(calendarDate) : null
      const dateContext = [
        `Today: ${withWeekday(todayKey)}`,
        calendarKey
          ? `Calendar note date: ${withWeekday(calendarKey)} — the day open in the Calendar; it may differ from today.`
          : '',
      ]
        .filter(Boolean)
        .join('\n')

      // Agenda (agentes do Calendar): a janela e o cabeçalho vêm do agente.
      if (policy.agenda && !calendarKey) {
        addErrorCard(
          activeId,
          cmd,
          cardQuery,
          "This note's title is not a valid calendar date (DD/MM/YYYY).",
          commandId
        )
        return true
      }
      let agendaInput: AgendaInput | null = null
      let agendaHeader = ''
      let agendaPlanDays: { from: string; to: string } | undefined
      if (policy.agenda && calendarKey) {
        const agendaWindow = policy.agenda({ calendarKey, todayKey, statuses: statusRegistry })
        agendaPlanDays = agendaWindow.planDays
        agendaInput = {
          today: todayKey,
          tasks,
          notes,
          notebooks,
          defs: noteTypes.defs,
          statuses: statusRegistry,
          checklist: taskChecklist,
          disabledNotebookIds,
          from: agendaWindow.from,
          to: agendaWindow.to,
          done: agendaWindow.done,
        }
        agendaHeader = agendaWindow.header
      }
      const agenda = agendaInput ? selectAgenda(agendaInput) : null

      const noteContent = policy.note === 'none' ? '' : activeNote?.content ?? ''
      // Notas datadas no dia da nota do Calendar (a agenda já as cobre).
      const datedNotes =
        calendarKey && policy.datedNotes && !agenda
          ? datedNotesForDay(notes, noteTypes.defs, calendarKey, disabledNotebookIds)
          : []
      const contextContents = [
        noteContent,
        ...(agenda ? agendaContents(agenda) : []),
        ...datedNotes.map((e) => e.note.content),
      ]
      const embeds = await loadEmbedResponses(contextContents, resolveNoteContent)
      if (contextContents.some((c) => c.includes('data:image/'))) setPrepareStatus(commandId, 'Reading images…')
      const imageTexts = await ocrTextsForContent(contextContents.join('\n'))
      const toAiText = (content: string) =>
        cleanNoteContentForAi(content, {
          resolveNoteTitle: resolveAiNoteTitle,
          resolveEmbed: (id) => embeds.get(id),
          resolveLinkedNoteContent: resolveAiNoteContent,
          resolveImageText: (dataUrl) => imageTexts.get(dataUrl),
        })

      // Texto da nota pelo modo do agente: `full` leva os blocos de IA
      // citados; `userText` e `termSnippet` só o texto do usuário.
      const noteText = policy.note === 'full' ? toAiText(noteContent) : ''
      const userText =
        policy.note === 'userText' || policy.note === 'termSnippet'
          ? cleanNoteContentForAi(noteContent, {
              resolveNoteTitle: resolveAiNoteTitle,
              resolveLinkedNoteContent: resolveAiNoteContent,
              resolveImageText: (dataUrl) => imageTexts.get(dataUrl),
            })
          : ''
      let noteSection = noteText
      let noteHeading = 'Current note content'
      if (policy.note === 'userText') {
        noteSection = userText
        noteHeading = 'User text (written by the user)'
      } else if (policy.note === 'termSnippet') {
        noteSection = termSnippet(userText, query)
        noteHeading = 'Note excerpt (around the term, or the beginning of the note)'
      }

      // Nota quase vazia (só blocos de IA também conta): aviso sem chamar o modelo.
      if (policy.minUserTextChars && userText.trim().length < policy.minUserTextChars) {
        addErrorCard(activeId, cmd, cardQuery, policy.tooShortMessage ?? CRITIQUE_TOO_SHORT, commandId)
        return true
      }

      // Blocos extras, nesta ordem: metadados da nota, definição anterior,
      // blocos de IA da nota e aviso da web.
      const extraContext: string[] = []
      if (policy.noteMeta && activeNote) {
        const notebookName = activeNote.notebookId
          ? notebooks.find((nb) => nb.id === activeNote.notebookId)?.name.trim()
          : undefined
        const lines = [`Notebook: ${notebookName || 'No notebook'}`]
        const type = activeNote.typeId ? noteTypes.types.find((t) => t.id === activeNote.typeId) : undefined
        if (type) {
          lines.push(`Note type: ${type.name}`)
          const props = propertiesForAi(activeNote, noteTypes.defs)
          if (props.length > 0) lines.push(`Properties: ${props.map((p) => `${p.name}: ${p.value}`).join('; ')}`)
        }
        extraContext.push(lines.join('\n'))
      }
      if (policy.previousDefinition && query.trim()) {
        try {
          const rows = await storage.getCompletedResponsesByCommands(DEFINE_COMMANDS)
          const prev = findPreviousDefinition(query, rows)
          if (prev) {
            const prevNote = prev.noteId ? notes.find((n) => n.id === prev.noteId) : undefined
            const where =
              prev.noteId === activeId
                ? 'this same note'
                : prevNote
                  ? `note "${prevNote.title.trim() || 'Untitled'}"`
                  : 'a deleted note'
            extraContext.push(formatPreviousDefinition(prev, where))
          }
        } catch (err) {
          console.warn('previous definition lookup failed (continuing without):', err)
        }
      }
      if (policy.note === 'userText') {
        const blocks = [...new Set(collectEmbedIds(noteContent))]
          .map((id) => embeds.get(id))
          .filter((r): r is AiResponse => !!r && r.status === 'completed' && r.response.trim() !== '')
          .map((r) => {
            const body = r.response.trim()
            const text = body.length > AI_BLOCK_MAX_CHARS ? `${body.slice(0, AI_BLOCK_MAX_CHARS)} [truncated]` : body
            return `[${getToggleTitle(r.command, r.query)}]\n${text}`
          })
        if (blocks.length > 0) {
          extraContext.push(
            `AI blocks already in the note (written by AI, they already complement it; not the user's text):\n\n${blocks.join('\n\n')}\n\n---`
          )
        }
      }

      let searchContext: string | undefined
      let startQuery = cardQuery
      if (policy.web === 'required' && query.trim()) {
        setPrepareStatus(commandId, 'Searching the web…')
        try {
          const results = await webSearch(query)
          searchContext = formatSearchResults(results)
        } catch (err) {
          console.warn('webSearch failed:', err)
        }
      } else if (policy.web === 'withQuery' && query.trim()) {
        if (await hasTavilyKey()) {
          setPrepareStatus(commandId, 'Searching the web…')
          try {
            const results = await webSearch(query)
            searchContext = formatSearchResults(results)
          } catch (err) {
            console.warn('webSearch failed:', err)
            extraContext.push(EXPAND_SEARCH_FAILED)
          }
        } else {
          extraContext.push(EXPAND_NO_TAVILY)
        }
      } else if (policy.web === 'since') {
        const since = await prepareSinceContext(
          {
            instruction: query,
            note: activeNote ?? { createdAt: Date.now() },
            noteId: activeId,
            calendarKey,
            responses: [...embeds.values()],
            userText,
            todayKey,
            onSearch: () => setPrepareStatus(commandId, 'Searching the web…'),
          },
          sinceSearch
        )
        if ('error' in since) {
          addErrorCard(activeId, cmd, cardQuery, since.error, commandId)
          return true
        }
        startQuery = since.titleQuery ?? cardQuery
        extraContext.push(...since.extraContext)
        searchContext = since.searchContext
      }

      const notebookId = activeNote?.notebookId ?? null
      let ragContext: string | undefined
      let ragSources: AiSource[] | undefined
      const rag = policy.rag
      if (rag?.pipeline === 'vector' && notebookId) {
        // Opcional: qualquer falha segue sem os trechos.
        setPrepareStatus(commandId, 'Searching notebook sources…')
        try {
          const rawIds = await getNotebookVisibleDocumentIds(notebookId)
          const visibleDocIds = await resolveSearchableIds(rawIds, {
            notebookId,
            excludeNoteId: activeNote?.id ?? null,
            includeAiFolders: true,
          })
          const queryText = query.trim() || (noteText || userText).slice(0, 500)
          if (visibleDocIds.length > 0 && queryText) {
            const embedding = await embedText(queryText)
            const chunks = await documentsSearchByIds(visibleDocIds, embedding, rag.topK)
            if (chunks.length > 0) {
              ragContext = formatRagContext(chunks)
              ragSources = chunks.map((c) => ({
                documentId: c.documentId,
                documentName: c.documentName,
                chunkIndex: c.chunkIndex,
                snippet: c.snippet,
              }))
            }
          }
        } catch (err) {
          console.warn('RAG context failed (continuing without):', err)
        }
      } else if (rag?.pipeline === 'hybrid') {
        // A busca do chat (reescrita + híbrida + rerank), no mesmo escopo;
        // sem fontes, erro sem chamar o modelo.
        if (!notebookId) {
          addErrorCard(
            activeId,
            cmd,
            cardQuery,
            'This note does not belong to a notebook. /docs requires a notebook with indexed documents.',
            commandId
          )
          return true
        }
        setPrepareStatus(commandId, 'Searching notebook sources…')
        const scope = { notebookId, excludeNoteId: activeNote?.id ?? null, includeAiFolders: true }
        let rawIds: string[]
        let searchableIds: string[]
        try {
          rawIds = await getNotebookVisibleDocumentIds(notebookId)
          searchableIds = await resolveSearchableIds(rawIds, scope)
        } catch (err) {
          console.warn('getNotebookVisibleDocumentIds failed:', err)
          addErrorCard(activeId, cmd, cardQuery, 'Failed to query notebook documents.', commandId)
          return true
        }
        if (searchableIds.length === 0) {
          addErrorCard(
            activeId,
            cmd,
            cardQuery,
            'No documents visible in this notebook. Open the notebook documents selector to select documents from the Knowledge Base.',
            commandId
          )
          return true
        }
        let selected: RagCandidate[]
        try {
          const res = await ragRetrieve(
            { ids: rawIds, ...scope },
            ragMessage(query),
            [],
            localStorage.getItem(RAG_REWRITE_MODEL_KEY)
          )
          selected = res.selected
        } catch (err) {
          console.warn('ragRetrieve failed:', err)
          addErrorCard(
            activeId,
            cmd,
            cardQuery,
            'Could not retrieve relevant document excerpts. Check your connection and try again.',
            commandId
          )
          return true
        }
        if (selected.length === 0) {
          addErrorCard(activeId, cmd, cardQuery, DOCS_NOT_FOUND, commandId)
          return true
        }
        ragContext = formatDocsContext(selected)
        ragSources = docsSources(selected)
      }

      // Notas de plano da agenda entram pelo resumo do app (o mesmo do coach).
      // Os livros do Reader só são lidos se alguma nota datada pode ser plano.
      const planSummaries =
        agenda && agendaInput
          ? agendaPlanSummaries({
              notes: agenda.datedNotes.map((e) => e.note),
              defs: noteTypes.defs,
              types: noteTypes.types,
              notebooks,
              books: agenda.datedNotes.some((e) => isPlanType(e.note.typeId, noteTypes.defs))
                ? await loadReaderBooks()
                : [],
              todayKey,
              disabledNotebookIds,
              planDays: agendaPlanDays,
            })
          : null
      // Trackers da semana da agenda (só /week-review); falha de leitura = sem o bloco.
      const trackersWeek =
        policy.trackers && agendaInput
          ? await loadTrackersWeekText(agendaInput.from, todayKey, { notes, types: noteTypes.types }).catch(() => null)
          : null
      const agendaContext =
        agenda && agendaInput && planSummaries
          ? `${agendaHeader}\n\n${formatAgendaContext(agenda, agendaInput, toAiText, planSummaries)}${trackersWeek ? `\n\n${trackersWeek}` : ''}\n\n---`
          : undefined

      let datedNotesContext: string | undefined
      if (datedNotes.length > 0) {
        const datedEntries = datedNotes
          .map(({ note, match }) => ({
            title: `${note.title.trim() || 'Untitled'} · ${formatNoteDateMatch(match)}`,
            content: toAiText(note.content),
          }))
          .filter((e) => e.content)
        if (datedEntries.length > 0) {
          datedNotesContext = formatDatedNotesContext(datedEntries)
        }
      }

      const userMessage = buildUserMessage({
        command: cmd,
        description: def.description,
        query,
        noteContent: noteSection,
        noteHeading,
        dateContext,
        searchContext,
        ragContext,
        agendaContext,
        datedNotesContext,
        extraContext,
      })
      const systemPrompt = AGENT_PROMPTS.get(def.name) ?? ''

      // Log dos contextos montados para o slash command (complementa o log
      // do payload final em useAi.ts).
      if (import.meta.env.DEV) console.log('[Monet AI] Command contexts', {
        cmd,
        query,
        model: modelId,
        systemPrompt,
        dateContext,
        searchContext,
        ragContext,
        agendaContext,
        datedNotesContext,
        extraContext,
        userMessage,
      })

      await start({
        noteId: activeId,
        model: modelId,
        command: cmd,
        query: startQuery,
        commandId,
        systemPrompt,
        userMessage,
        sources: ragSources,
      })
      return true
    },
    [activeId, activeNote, modelId, models.length, prepare, setPrepareStatus, start, addErrorCard, notes, tasks, notebooks, statusRegistry, taskChecklist, noteTypes.defs, noteTypes.types, disabledNotebookIds, resolveAiNoteTitle, resolveAiNoteContent]
  )

  // Falha inesperada no preparo: o card do Enter vira card de erro (não fica
  // preparando para sempre). Também é o Retry dos cards.
  const runCommand = useCallback(
    async (request: CommandExecutionRequest) => {
      try {
        return await handleCommand(request)
      } catch (err) {
        console.error('command execution failed', err)
        if (activeId) {
          const query = findAgent(request.cmd)?.command.takesQuery ? request.query : ''
          addErrorCard(activeId, request.cmd, query, 'Could not prepare the request. Try again.', request.commandId)
        }
        return true
      }
    },
    [handleCommand, addErrorCard, activeId]
  )

  const effectiveNotebookWidth = notebookCollapsed ? COLLAPSED_PANEL_WIDTH : notebookWidth
  // Com cadernos ocultos vale a largura "wide" (clampada ao teto maior, sem
  // regravar); com cadernos visíveis, a normal de sempre.
  const columnWidth = notebookCollapsed
    ? Math.min(WIDE_MAX_WIDTH, wideSidebarWidth)
    : sidebarWidth
  const setColumnWidth = notebookCollapsed ? setWideSidebarWidth : setSidebarWidth
  const effectiveSidebarWidth = sidebarCollapsed ? COLLAPSED_PANEL_WIDTH : columnWidth

  function updateActive(patch: Partial<Note>) {
    if (!activeNote) return
    void saveNote({ ...activeNote, ...patch, updatedAt: Date.now() })
  }

  // Nome vem do campo inline da lista de cadernos (vazio já é recusado lá).
  async function handleCreateNotebook(name: string) {
    if (!name.trim()) return
    // Nome reservado: abre o Quick Notes em vez de criar outro, e avisa.
    if (isReservedNotebookName(name)) {
      setActiveNotebookId(await ensureInbox())
      setActiveId(null)
      setNotice({ message: `${QUICK_NOTES_NAME} already exists. Opened it.` })
      return
    }
    const nb = await createNotebook(name)
    setActiveNotebookId(nb.id)
    setActiveId(null)
    setNotebookOrder((prev) => {
      const next = [nb.id, ...prev]
      saveOrder('monet:notebook-order', next)
      return next
    })
  }

  // Nota nova no topo do caderno. `typeId`: "New <tipo>" (nota com o template
  // do tipo como conteúdo).
  async function createTypedNote(notebookId: string, subjectId: string | null, typeId: string | null) {
    const note = await createNote(notebookId, subjectId)
    if (typeId) {
      const template = noteTypes.types.find((t) => t.id === typeId)?.template
      if (template) await saveNote({ ...note, content: template, updatedAt: Date.now() })
      await setNoteType(note.id, typeId)
    }
    setNoteOrder((prev) => {
      const next = [note.id, ...prev]
      saveNoteOrder(next)
      return next
    })
    return note
  }

  async function handleCreateNote(typeId: string | null = null) {
    if (!activeNotebookId) return
    const note = await createTypedNote(activeNotebookId, activeSubjectId, typeId)
    setActiveId(note.id)
  }

  // Ctrl+P sem resultado: "Create note “…”" no caderno do `#` (senão o ativo,
  // senão o Quick Notes), com o tipo do `type:` (e o template) e a tag do `tag:`.
  async function handleCreateNoteFromSearch(
    title: string,
    { notebookId, typeId, tag }: { notebookId: string; typeId: string | null; tag: string | null }
  ) {
    const target =
      notebookId === INBOX_NOTEBOOK_ID || notebookId === calendarNotebookId ? await ensureInbox() : notebookId
    const note = await createTypedNote(target, null, typeId)
    const template = typeId ? noteTypes.types.find((t) => t.id === typeId)?.template : undefined
    await saveNote({
      ...note,
      title,
      content: template ?? note.content,
      tags: tag ? [tag] : note.tags,
      updatedAt: Date.now(),
    })
    setSearchPaletteOpen(false)
    handleNavigateToNote(target, note.id)
  }

  // Ctrl+N: nota vazia no Quick Notes, aberta com o foco no título (o Editor
  // remontado pela key foca o título de nota vazia). Se o Quick Notes já tem
  // uma nota vazia (a aberta primeiro), volta a ela em vez de empilhar outra.
  async function handleQuickNote() {
    const notebookId = await ensureInbox()
    const blank =
      notesRef.current.find((n) => n.id === activeId && isBlankQuickNote(n)) ??
      notesRef.current.find(isBlankQuickNote)
    const noteId = blank ? blank.id : (await createTypedNote(notebookId, null, null)).id
    setActiveMode('notebook')
    setActiveNotebookId(notebookId)
    setActiveSubjectId(null)
    setSearch('')
    setActiveId(noteId)
    // Mesma nota: nada muda no state, então o efeito de navegação não fecha a
    // área (Tasks, board) e o Editor montado não refoca sozinho.
    if (blank && blank.id === activeId) {
      setMainArea(NOTES_AREA)
      document.querySelector<HTMLInputElement>('[data-note-title]')?.focus()
    }
  }
  quickNoteRef.current = () => void handleQuickNote()

  // "New" do board: nota do tipo no caderno escolhido pelo board (null =
  // Quick Notes), com os valores da coluna/seção gravados pelo setter das
  // propriedades, aberta no modal sobre o board.
  async function handleCreateBoardNote(
    typeId: string,
    notebookId: string | null,
    properties: Record<string, MetadataValue>
  ) {
    const note = await createTypedNote(notebookId ?? (await ensureInbox()), null, typeId)
    if (Object.keys(properties).length > 0) await setNoteProperties(note.id, properties)
    openBoardNote(note, [])
  }

  // Troca o tipo da nota aberta (§4.5): valores migram por nome + tipo de
  // dado; os sem correspondente ficam guardados, com confirmação. O template do
  // tipo novo só entra em nota vazia.
  async function handleSetNoteType(typeId: string | null) {
    const note = activeNote
    if (!note) return
    const props = note.properties ?? {}
    const { next, hidden } = migrateProperties(
      props,
      typeDefs(noteTypes.defs, activeNoteType?.id),
      typeDefs(noteTypes.defs, typeId)
    )
    if (hidden.length > 0) {
      const ok = await confirm(
        `Switch type? These properties will be hidden (values are kept): ${hidden.map((d) => d.name).join(', ')}.`,
        { title: 'Change note type', confirmLabel: 'Switch' }
      )
      if (!ok) return
    }
    // Deixar de ser TODOS desvincula as tasks dela (não as apaga).
    const linked = isTodosNote(note) && typeId !== TODOS_TYPE_ID ? todosTaskCount.get(note.id) ?? 0 : 0
    if (linked > 0) {
      const ok = await confirm(
        `${linked} task${linked === 1 ? '' : 's'} stop belonging to this TODOS (they are not deleted).`,
        { title: 'Change note type', confirmLabel: 'Switch' }
      )
      if (!ok) return
    }
    if (!(await setNoteType(note.id, typeId))) return
    if (linked > 0) await detachTodosChildren(new Set([note.id]))
    if (next !== props) await setNoteProperties(note.id, next)
    const template = typeId ? noteTypes.types.find((t) => t.id === typeId)?.template : null
    const fresh = notesRef.current.find((n) => n.id === note.id)
    if (template && fresh && fresh.content.trim() === '') {
      void saveNote({ ...fresh, content: template, updatedAt: Date.now() })
    }
  }

  // Valor vazio sai do JSON (checkbox `false` conta como valor).
  function handleNotePropertyChange(defId: string, value: MetadataValue) {
    if (!activeNote) return
    void setNoteProperties(activeNote.id, withPropertyValue(activeNote.properties, defId, value))
  }

  // "Insert template": acrescenta ao fim, nunca sobrescreve.
  function handleInsertTemplate() {
    const template = activeNoteType?.template
    if (!activeNote || !template) return
    const body = activeNote.content.trimEnd()
    updateActive({ content: body ? `${body}\n\n${template}` : template })
  }

  async function handleDeleteNotebook(id: string) {
    if (id === INBOX_NOTEBOOK_ID || id === CALENDAR_NOTEBOOK_ID) return
    // As tasks do caderno (com as notas-corpo) vão para o Quick Notes ANTES da
    // exclusão em cascata das notas do caderno.
    const { movedNoteIds, ok } = await relocateNotebookTasks(id, await ensureInbox())
    if (!ok) {
      setStructureError("Failed to move the notebook's tasks to Quick Notes. The notebook was kept.")
      return
    }
    setStructureError(null)
    if (tasksFilter === id) setTasksFilter(null)
    // Falhou no banco: o caderno volta no próximo load, então o chat, as fontes
    // web e as notas ficam.
    if (!(await removeNotebook(id))) return
    // A pasta de chat do caderno sai junto, com as conversas e a pasta web.
    // Depois do removeNotebook: com o caderno ainda no estado, o chat das
    // Anotações recriaria a pasta.
    const chatFolderId = deleteNotebookChatFolder(id)
    if (chatFolderId) {
      deleteChatWebFolder(chatFolderId).catch((err) =>
        console.error('failed to delete web sources folder', err)
      )
    }
    const childNotes = notes.filter((n) => n.notebookId === id && !movedNoteIds.has(n.id))
    // Tasks (já no Quick Notes) das TODOS apagadas ficam sem TODOS.
    await detachTodosChildren(new Set(childNotes.filter(isTodosNote).map((n) => n.id)))
    childNotes.forEach((n) => removeNote(n.id))
    if (activeNotebookId === id) {
      setActiveNotebookId(null)
      setActiveSubjectId(null)
      setActiveId(null)
    }
    setNotebookOrder((prev) => {
      const next = prev.filter((x) => x !== id)
      saveOrder('monet:notebook-order', next)
      return next
    })
  }

  async function handleDeleteNote(id: string) {
    // As tasks da TODOS ficam sem TODOS (não são apagadas).
    await detachTodosChildren(new Set([id]))
    await removeNote(id)
    if (activeId === id) setActiveId(null)
    setNoteOrder((prev) => {
      const next = prev.filter((x) => x !== id)
      saveNoteOrder(next)
      return next
    })
  }

  // Arquivar/desarquivar (R2). Arquivar uma TODOS com tasks abertas pergunta
  // antes (R6); nada é arquivado sozinho.
  async function handleSetArchived(noteId: string, archived: boolean) {
    const note = notesRef.current.find((n) => n.id === noteId)
    if (!note) return
    if (!archived) {
      await setNoteArchived(noteId, false)
      return
    }
    if (isTodosNote(note)) {
      const open = tasks.filter((t) => t.parentNoteId === noteId && isOpen(t))
      if (open.length > 0) {
        const choice = await choose(
          `"${note.title.trim() || 'Untitled'}" has ${open.length} open task${open.length === 1 ? '' : 's'}. Archived TODOS keep their tasks linked.`,
          {
            title: 'Archive TODOS',
            confirmLabel: 'Archive anyway',
            altLabel: 'Mark open as Dropped and archive',
            cancelLabel: 'Cancel',
            destructive: false,
          }
        )
        if (choice === 'cancel') return
        if (choice === 'alt') {
          if (!(await updateTasks(open.map((t) => ({ id: t.id, patch: { status: 'dropped' } }))))) return
        }
      }
    }
    await setNoteArchived(noteId, true)
  }

  // Nome vem do campo inline da lista; o subject criado fica selecionado.
  async function handleCreateSubject(name: string) {
    if (!activeNotebookId || !name.trim()) return
    const subject = await createSubject(name)
    if (subject) handleSelectSubject(subject.id)
  }

  // Visão Tasks filtrada por um caderno ("Show all" da seção de tasks da
  // coluna de notas).
  function openNotebookTasks(notebookId: string) {
    setTasksFilter(notebookId)
    setTasksSummaryFilter(null)
    setMainArea({ kind: 'tasks' })
  }

  function handleSelectSubject(id: string | null) {
    setActiveSubjectId(id)
    if (id === null) return
    const first = applyOrder(
      notes.filter((n) => n.notebookId === activeNotebookId && n.subjectId === id && !n.archivedAt),
      noteOrder
    )[0]
    autoOpenNote(first?.id ?? null)
  }

  // Apagar subject pergunta o destino das notas: ficam no caderno (sem
  // subject) ou são apagadas. As notas mantidas são gravadas ANTES do
  // deleteSubject, que cascade-deleta as notas do subject; falha aborta.
  async function handleDeleteSubject(id: string) {
    const subject = subjects.find((s) => s.id === id)
    if (!subject) return
    const childNotes = notes.filter((n) => n.subjectId === id)
    const subjectName = subject.name.trim() || 'unnamed'
    const count = childNotes.length
    if (count === 0) {
      const ok = await confirm(`The subject "${subjectName}" has no notes.`, {
        title: 'Delete subject',
        confirmLabel: 'Delete subject',
      })
      if (!ok) return
    } else {
      const plural = count === 1 ? '' : 's'
      const choice = await choose(
        `"${subjectName}" has ${count} note${plural}. Keep them in the notebook, without a subject, or delete them with the subject. Deleted notes can't be recovered.`,
        {
          title: 'Delete subject',
          confirmLabel: `Delete ${count} note${plural}`,
          altLabel: 'Keep notes in notebook',
          cancelLabel: 'Cancel',
          destructive: true,
        }
      )
      if (choice === 'cancel') return
      if (choice === 'alt') {
        let failed = false
        try {
          for (const n of childNotes) {
            // Nota-corpo de task reatribuída volta ao subject "Tasks".
            const subjectId =
              n.notebookId && tasks.some((t) => t.noteId === n.id) ? tasksSubjectId(n.notebookId) : null
            if (!(await saveNote({ ...n, subjectId, updatedAt: Date.now() }))) failed = true
          }
        } catch (err) {
          console.error('failed to keep subject notes', err)
          failed = true
        }
        if (failed) {
          void refreshNotes().catch((err) => console.error('failed to reload notes', err))
          setStructureError('Failed to keep the notes. The subject was kept.')
          return
        }
        setStructureError(null)
        await removeSubject(id)
        if (activeSubjectId === id) setActiveSubjectId(null)
        return
      }
    }
    await removeSubject(id)
    await detachTodosChildren(new Set(childNotes.filter(isTodosNote).map((n) => n.id)))
    await Promise.all(childNotes.map((n) => removeNote(n.id)))
    if (activeSubjectId === id) setActiveSubjectId(null)
    if (childNotes.some((n) => n.id === activeId)) setActiveId(null)
  }

  // Subject → caderno (inverso do handleMoveNotebook): as notas do subject vão
  // para a raiz de um caderno com o nome dele — o de mesmo nome, se existir
  // (mesma regra do resolveProject), ou um novo, que herda a visibilidade de
  // RAG da origem. As notas são gravadas ANTES do deleteSubject, que
  // cascade-deleta as notas do subject; falha em qualquer gravação aborta sem
  // apagar o subject.
  async function handleTurnSubjectIntoNotebook(id: string) {
    const subject = subjects.find((s) => s.id === id)
    if (!subject || isTasksSubject(subject)) return
    const sourceId = subject.notebookId
    if (sourceId === CALENDAR_NOTEBOOK_ID) return
    const name = subject.name.trim() || 'unnamed'
    let destId = findNotebookByName(notebooks, name)?.id
    if (!destId) {
      const nb = await createNotebook(name)
      destId = nb.id
      if (disabledNotebookIds.has(sourceId)) await setNotebookIndexEnabled(nb.id, false)
      setNotebookOrder((prev) => {
        const i = prev.indexOf(sourceId)
        const next = i >= 0 ? [...prev.slice(0, i + 1), nb.id, ...prev.slice(i + 1)] : [nb.id, ...prev]
        saveOrder('monet:notebook-order', next)
        return next
      })
    }
    const childNotes = notes.filter((n) => n.subjectId === id)
    // Nota-corpo de task reatribuída a este subject volta ao subject "Tasks"
    // do destino, junto com a task.
    const taskByNoteId = new Map(tasks.flatMap((t) => (t.noteId ? [[t.noteId, t] as const] : [])))
    const moved: Note[] = []
    let failed = false
    try {
      for (const n of childNotes) {
        const task = taskByNoteId.get(n.id)
        if (task) {
          if (!(await relocateTask(task, destId))) failed = true
          continue
        }
        const next = { ...n, notebookId: destId, subjectId: null, updatedAt: Date.now() }
        if (!(await saveNote(next))) failed = true
        else moved.push(next)
      }
    } catch (err) {
      console.error('failed to move subject notes', err)
      failed = true
    }
    if (failed) {
      // O saveNote atualiza a memória antes de gravar e devolve false na
      // falha, por isso a falha relê do banco.
      void refreshNotes().catch((err) => console.error('failed to reload notes', err))
      setStructureError('Failed to turn subject into notebook. The subject was kept.')
      return
    }
    setStructureError(null)
    await removeSubject(id)
    if (destId === sourceId) {
      if (activeSubjectId === id) setActiveSubjectId(null)
      return
    }
    setMainArea(NOTES_AREA)
    setActiveNotebookId(destId)
    setActiveSubjectId(null)
    if (!childNotes.some((n) => n.id === activeId)) {
      const movedIds = new Set(moved.map((n) => n.id))
      const destNotes = [
        ...moved,
        ...notes.filter(
          (n) => n.notebookId === destId && !movedIds.has(n.id) && !isTaskBodyNote(n) && !n.archivedAt
        ),
      ]
      setActiveId(applyOrder(destNotes, noteOrder)[0]?.id ?? null)
    }
  }

  async function handleRenameSubject(id: string, name: string) {
    const subject = subjects.find((s) => s.id === id)
    if (!subject) return
    await saveSubject({ ...subject, name: name.trim() || subject.name, updatedAt: Date.now() })
  }

  function handleReorderSubjects(newOrder: string[]) {
    void reorderSubjects(newOrder)
  }

  // Nota diária do Calendar para `date` (criada se ainda não existir), sem
  // navegar até ela. Nunca cria sem consultar o banco: a keep cria a nota do
  // dia direto nele, sem passar pelo estado desta janela. Criações em
  // andamento por título: um duplo clique no dia não cria duas.
  const calendarNoteCreations = useRef(new Map<string, Promise<Note | null>>())
  const ensureCalendarNote = useCallback(
    async (date: Date): Promise<Note | null> => {
      if (!calendarNotebookId) return null
      const title = formatCalendarTitle(date)
      const existing = notesRef.current.find(
        (n) => n.notebookId === calendarNotebookId && n.title === title
      )
      if (existing) return existing
      const pending = calendarNoteCreations.current.get(title)
      if (pending) return pending
      const creation = (async (): Promise<Note | null> => {
        let stored: Note | null
        try {
          stored = await storage.findNoteByTitle(calendarNotebookId, title)
        } catch (err) {
          // Melhor não abrir do que duplicar.
          console.error('calendar note lookup failed', err)
          return null
        }
        if (stored) {
          // O estado passa a ter a nota criada pela keep.
          await refreshNotes()
          return stored
        }
        const note = await createNote(calendarNotebookId)
        const filled: Note = { ...note, title, updatedAt: Date.now() }
        await saveNote(filled)
        setNoteOrder((prev) => {
          const next = [filled.id, ...prev]
          saveNoteOrder(next)
          return next
        })
        return filled
      })()
      calendarNoteCreations.current.set(title, creation)
      try {
        return await creation
      } finally {
        calendarNoteCreations.current.delete(title)
      }
    },
    [calendarNotebookId, createNote, saveNote, refreshNotes]
  )

  // Botão "Open Monet" da keep: abre a nota de hoje sobre a lista recém-lida
  // do banco (conteúdo fresco da keep). Fica depois de `ensureCalendarNote`,
  // que ele usa nas deps.
  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    void listen('open-today-note', () => {
      void (async () => {
        try {
          await refreshNotes()
          const note = await ensureCalendarNote(new Date())
          setActiveMode('notebook')
          setActiveSubjectId(null)
          setActiveNotebookId(CALENDAR_NOTEBOOK_ID)
          if (note) setActiveId(note.id)
        } catch (err) {
          console.error('open-today-note failed', err)
        }
      })()
    }).then((fn) => {
      if (cancelled) fn()
      else unlisten = fn
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [refreshNotes, ensureCalendarNote])

  // `auto`: a nota do dia aberta sozinha ao escolher o caderno Calendar (só
  // entra na aba Open se o usuário ficar nela).
  const handleCalendarDayClick = useCallback(
    async (date: Date, auto = false) => {
      if (!calendarNotebookId) return
      setActiveNotebookId(calendarNotebookId)
      const note = await ensureCalendarNote(date)
      if (!note) return
      if (auto) autoOpenNote(note.id)
      else setActiveId(note.id)
    },
    [calendarNotebookId, ensureCalendarNote, autoOpenNote]
  )

  // Weekly review: acrescenta o markdown ao fim da nota diária de hoje (nunca
  // sobrescreve). `askAi` acrescenta também uma linha `/week-review` e abre a
  // nota para o usuário executá-la com Enter — a IA nunca roda sozinha.
  const saveWeeklyReview = useCallback(
    // false = não gravou (o Review mantém a reflexão e mostra o erro).
    async (markdown: string, askAi: boolean): Promise<boolean> => {
      const note = await ensureCalendarNote(new Date())
      if (!note || !calendarNotebookId) return false
      // A keep salva a nota de hoje direto no banco sem passar pelo estado da
      // main: parte da versão mais recente entre o banco e o estado local.
      const local = notesRef.current.find((n) => n.id === note.id) ?? note
      const stored = await storage.getNote(note.id).catch(() => null)
      const current = stored && stored.updatedAt > local.updatedAt ? stored : local
      const block = askAi
        ? `${markdown}\n\n/week-review`
        : markdown
      const content = current.content.trim() ? `${current.content.trimEnd()}\n\n${block}` : block
      // O saveNote avisa a keep, que recarrega a nota; senão o próximo autosave
      // dela apagaria o review.
      if (!(await saveNote({ ...current, content, updatedAt: Date.now() }))) return false
      if (askAi) {
        setMainArea(NOTES_AREA)
        setActiveNotebookId(calendarNotebookId)
        setActiveId(note.id)
      }
      return true
    },
    [ensureCalendarNote, calendarNotebookId, saveNote]
  )

  const handleMergeNotes = useCallback(
    async (sourceId: string, targetId: string) => {
      const source = notes.find((n) => n.id === sourceId)
      const target = notes.find((n) => n.id === targetId)
      if (!source || !target) return
      // A origem entra no fim, sob um título com o nome dela; as tags somam.
      const sourceTitle = source.title.trim()
      const sourceBlock = sourceTitle ? `## ${sourceTitle}\n\n${source.content}` : source.content
      const mergedContent = target.content ? target.content + '\n\n---\n\n' + sourceBlock : sourceBlock
      const tagKeys = new Set(target.tags.map(tagKey))
      const mergedTags = [...target.tags, ...source.tags.filter((t) => !tagKeys.has(tagKey(t)))]
      if (!(await saveNote({ ...target, content: mergedContent, tags: mergedTags, updatedAt: Date.now() }))) {
        setStructureError('Failed to merge notes. Both notes were kept.')
        void refreshNotes().catch((err) => console.error('failed to reload notes', err))
        return
      }
      // Tasks da TODOS de origem: passam para o destino se ele também é TODOS;
      // senão ficam sem TODOS.
      let tasksOk: boolean
      if (isTodosNote(target)) {
        const changes = tasks
          .filter((t) => t.parentNoteId === sourceId)
          .map((t) => ({ id: t.id, patch: { parentNoteId: targetId } }))
        tasksOk = changes.length > 0 ? await updateTasks(changes) : true
      } else {
        tasksOk = await detachTodosChildren(new Set([sourceId]))
      }
      // Falhou nas tasks: o destino volta ao conteúdo e às tags de antes, para
      // uma nova tentativa não duplicar o texto da origem.
      if (!tasksOk) {
        const reverted = await saveNote({ ...target, updatedAt: Date.now() })
        setStructureError(
          reverted
            ? 'Failed to merge notes: the tasks could not be moved. Both notes were kept.'
            : `Failed to merge notes: the tasks could not be moved. Both notes were kept, but "${target.title.trim() || 'Untitled'}" already has the text of "${sourceTitle || 'Untitled'}".`
        )
        if (!reverted) void refreshNotes().catch((err) => console.error('failed to reload notes', err))
        return
      }
      setStructureError(null)
      await removeNote(sourceId)
      if (activeId === sourceId) setActiveId(targetId)
    },
    [notes, saveNote, removeNote, activeId, tasks, updateTasks, detachTodosChildren, refreshNotes]
  )

  // Subjects oferecidos no seletor de uma linha da coluna: os do caderno da
  // própria nota (em All notes, cada linha pode ser de um caderno).
  const subjectsForNotebook = useCallback(
    (notebookId: string): Subject[] | Promise<Subject[]> =>
      notebookId === activeNotebookId
        ? columnSubjects
        : storage
            .getSubjects(notebookId)
            .then((list) => list.filter((s) => !isTasksSubject(s)))
            .catch(() => []),
    [activeNotebookId, columnSubjects]
  )

  const handleAssignNoteToSubject = useCallback(
    async (noteId: string, subjectId: string | null) => {
      const note = notes.find((n) => n.id === noteId)
      if (!note) return
      // Em All notes a linha pode ser de outro caderno: só aceita subject do
      // caderno da própria nota.
      if (subjectId !== null) {
        if (!note.notebookId) return
        const own = await storage.getSubjects(note.notebookId).catch(() => [])
        if (!own.some((s) => s.id === subjectId)) return
      }
      await saveNote({ ...note, subjectId, updatedAt: Date.now() })
    },
    [notes, saveNote]
  )

  const handleMoveNote = useCallback(
    async (noteId: string, destNotebookId: string) => {
      const note = notes.find((n) => n.id === noteId)
      if (!note) return
      if (note.notebookId === destNotebookId) return
      if (!(await saveNote({ ...note, notebookId: destNotebookId, subjectId: null, updatedAt: Date.now() }))) return
      const destName = notebooks.find((nb) => nb.id === destNotebookId)?.name ?? 'notebook'
      setNotice({
        message: `Moved to ${destName}`,
        action: { label: 'Open', onClick: () => handleNavigateToNote(destNotebookId, noteId) },
      })
    },
    [notes, notebooks, saveNote, handleNavigateToNote]
  )

  // Mover caderno inteiro: a origem vira um subject no destino (mesclando se
  // já houver subject com o mesmo nome), todas as notas da origem são
  // achatadas nesse subject e o caderno de origem deixa de existir. As notas
  // são re-salvas no destino ANTES do deleteNotebook, que cascade-deleta
  // notes/subjects da origem.
  const handleMoveNotebook = useCallback(
    async (sourceId: string, destId: string) => {
      if (sourceId === destId || sourceId === INBOX_NOTEBOOK_ID || sourceId === CALENDAR_NOTEBOOK_ID) return
      const source = notebooks.find((n) => n.id === sourceId)
      const dest = notebooks.find((n) => n.id === destId)
      if (!source || !dest) return
      const destSubjects = await storage.getSubjects(destId)
      let target = destSubjects.find((s) => s.name === source.name)
      if (!target) {
        const now = Date.now()
        const maxOrder = destSubjects.reduce((max, s) => Math.max(max, s.sortOrder), -1)
        target = {
          id: nanoid(),
          notebookId: destId,
          name: source.name,
          sortOrder: maxOrder + 1,
          createdAt: now,
          updatedAt: now,
        }
        await storage.saveSubject(target)
      }
      // Tasks (e notas-corpo) seguem para o subject "Tasks" do destino; só as
      // notas comuns são achatadas no subject com o nome da origem.
      const { movedNoteIds, ok } = await relocateNotebookTasks(sourceId, destId)
      if (!ok) {
        setStructureError("Failed to move the notebook's tasks. The notebook was kept.")
        return
      }
      if (tasksFilter === sourceId) setTasksFilter(null)
      const childNotes = notes.filter((n) => n.notebookId === sourceId && !movedNoteIds.has(n.id))
      const results = await Promise.all(
        childNotes.map((n) =>
          saveNote({ ...n, notebookId: destId, subjectId: target.id, updatedAt: Date.now() })
        )
      )
      if (results.includes(false)) {
        setStructureError(`Failed to move all notes. The notebook "${source.name}" was kept.`)
        void refreshNotes().catch((err) => console.error('failed to reload notes', err))
        return
      }
      setStructureError(null)
      // Documentos visíveis: o destino fica com a união das duas seleções
      // (lida antes do removeNotebook, que apaga a da origem). As pastas de
      // notas dos dois cadernos ficam de fora: são implícitas no destino.
      try {
        const [sourceVisible, destVisible] = await Promise.all([
          getNotebookVisibleDocumentIds(sourceId),
          getNotebookVisibleDocumentIds(destId),
        ])
        const implicit = new Set([notesFolderDocId(sourceId), notesFolderDocId(destId)])
        const union = [...new Set([...destVisible, ...sourceVisible])].filter((docId) => !implicit.has(docId))
        if (union.length !== destVisible.length) await replaceNotebookVisibility(destId, union)
      } catch (err) {
        console.error('failed to merge notebook document visibility', err)
      }
      if (!(await removeNotebook(sourceId))) return
      // A pasta de chat da origem vai para o destino (ver moveNotebookChatFolder).
      // Fundida numa pasta já existente, a pasta web dela é apagada: o
      // caminho dela no disco é o id da pasta de origem.
      const removedChatFolderId = moveNotebookChatFolder(sourceId, destId, dest.name)
      if (removedChatFolderId) {
        deleteChatWebFolder(removedChatFolderId).catch((err) =>
          console.error('failed to delete web sources folder', err)
        )
      }
      if (activeNotebookId === sourceId) {
        setActiveNotebookId(null)
        setActiveSubjectId(null)
        setActiveId(null)
      } else if (activeNotebookId === destId) {
        void refreshSubjects()
      }
      setNotebookOrder((prev) => {
        const next = prev.filter((x) => x !== sourceId)
        saveOrder('monet:notebook-order', next)
        return next
      })
    },
    [notebooks, notes, saveNote, removeNotebook, activeNotebookId, refreshSubjects, relocateNotebookTasks, tasksFilter, refreshNotes]
  )

  const handleCreateNotebookFromChat = useCallback(
    async (name: string) => {
      // Nome reservado: devolve o Quick Notes existente.
      if (isReservedNotebookName(name)) {
        const id = await ensureInbox()
        const now = Date.now()
        return notebooksRef.current.find((nb) => nb.id === id) ?? { id, name: QUICK_NOTES_NAME, createdAt: now, updatedAt: now }
      }
      const nb = await createNotebook(name)
      setNotebookOrder((prev) => {
        const next = [nb.id, ...prev.filter((x) => x !== nb.id)]
        saveOrder('monet:notebook-order', next)
        return next
      })
      return nb
    },
    [createNotebook, ensureInbox]
  )

  const handleCreateNoteFromChat = useCallback(
    async (
      notebookId: string,
      title: string,
      content: string,
      // `requestId` continua no 4º lugar (é o que o "Save to note" do Chat
      // passa) e segue sem uso aqui; o `typeId` é o 5º para não colidir com ele.
      _requestId?: string,
      typeId?: string | null,
      extra?: { tags?: string[]; properties?: Record<string, MetadataValue> }
    ) => {
      const note = await createNote(notebookId)
      const filled: Note = {
        ...note,
        title,
        content,
        tags: extra?.tags ?? note.tags,
        updatedAt: Date.now(),
      }
      if (!(await saveNote(filled))) throw new Error('Failed to save note.')
      if (typeId) {
        // O tipo fica fora do UPSERT do saveNote (de propósito): grava depois.
        await setNoteType(filled.id, typeId)
        if (extra?.properties && Object.keys(extra.properties).length > 0) {
          if (!(await setNoteProperties(filled.id, extra.properties))) {
            throw new Error('Failed to save note properties.')
          }
        }
      }
      setNoteOrder((prev) => {
        const next = [filled.id, ...prev.filter((x) => x !== filled.id)]
        saveNoteOrder(next)
        return next
      })
      return filled
    },
    [createNote, saveNote, setNoteType, setNoteProperties]
  )

  // "Save as Plan note" (resposta do planner, nas três superfícies do chat):
  // cria ou completa o tipo de plano (só o que falta, relido do banco: o
  // acréscimo é idempotente), cria a nota com as propriedades e, no
  // replanejamento, arquiva o plano antigo. "Save study profile" (tutor): nota
  // sem tipo com a tag do perfil. O "Try again" (mesmo requestId) reaproveita
  // a nota de plano já criada e refaz só as propriedades e o arquivamento.
  const agentNoteByRequestRef = useRef(new Map<string, Note>())
  const handleCreateAgentNoteFromChat = useCallback(
    async (req: AgentNoteRequest, requestId?: string): Promise<Note> => {
      if (req.kind === 'profile') {
        return handleCreateNoteFromChat(req.notebookId, req.title, req.content, undefined, null, {
          tags: [STUDY_PROFILE_TAG],
        })
      }
      if (req.kind === 'radarProfile') {
        return handleCreateNoteFromChat(req.notebookId, req.title, req.content, undefined, null, {
          tags: [RADAR_PROFILE_TAG],
        })
      }
      if (req.kind === 'paper') {
        // "Add to reading list": tipo Paper (só o que falta), nota e propriedades.
        // A main é a única que grava: se o artigo entrou na fila desde que o modal
        // abriu (o modal aberto na outra janela), devolve a nota que já existe. O
        // "Try again" (nota já criada neste pedido) segue direto para as propriedades.
        let note = requestId ? agentNoteByRequestRef.current.get(requestId) : undefined
        if (!note) {
          const existing = await findReadingListNote(req)
          if (existing) return existing
        }
        const setup = await setUpPaperType()
        for (const warning of setup.warnings) console.warn(warning)
        await noteTypes.reload()
        if (!note) {
          note = await handleCreateNoteFromChat(req.notebookId, req.title, req.content, undefined, setup.typeId)
          if (requestId) agentNoteByRequestRef.current.set(requestId, note)
        }
        const props = paperProperties(setup.ids, req)
        if (Object.keys(props).length > 0 && !(await setNoteProperties(note.id, props))) {
          throw new Error('Failed to save note properties.')
        }
        if (requestId) agentNoteByRequestRef.current.delete(requestId)
        return note
      }
      const [types, defs] = await Promise.all([storage.getNoteTypes(), storage.getMetadataDefs()])
      const p = planSaveChanges(types, defs.filter((d) => d.scope === 'note'))
      // Uma execução por linha, sem BEGIN/COMMIT (pool sqlx): falha parcial é
      // segura, a próxima gravação completa o que faltar.
      if (p.newType) await storage.saveNoteType(p.type)
      for (const d of p.newDefs) await storage.saveMetadataDef(d)
      if (p.newType || p.newDefs.length > 0) {
        await noteTypes.reload()
        emitTasksChanged()
      }
      const properties: Record<string, MetadataValue> = { [p.startDefId]: req.start, [p.endDefId]: req.end }
      if (req.capacity !== null) {
        properties[p.capacityDef.id] = p.capacityDef.type === 'number' ? req.capacity : String(req.capacity)
      }
      if (req.book) properties[p.bookDef.id] = req.book
      let note = requestId ? agentNoteByRequestRef.current.get(requestId) : undefined
      if (!note) {
        note = await handleCreateNoteFromChat(req.notebookId, req.title, req.content, undefined, p.type.id)
        if (requestId) agentNoteByRequestRef.current.set(requestId, note)
      }
      if (!(await setNoteProperties(note.id, properties))) throw new Error('Failed to save note properties.')
      if (requestId) agentNoteByRequestRef.current.delete(requestId)
      // Falha ao arquivar não desfaz a nota nova: o banner de erro das notas avisa.
      if (req.archiveNoteId) await setNoteArchived(req.archiveNoteId, true)
      return note
    },
    [handleCreateNoteFromChat, noteTypes.reload, setNoteProperties, setNoteArchived]
  )

  // "Save to note" da janela assistant (Ctrl+M): a main grava, para a lista e
  // a nota aberta no Editor refletirem a mudança. Só roda pelo clique do
  // usuário no modal da assistant.
  useEffect(
    () =>
      onAssistantNoteRequest(async (request, requestId) => {
        if (request.kind === 'create-notebook') {
          return { notebook: await handleCreateNotebookFromChat(request.name) }
        }
        if (request.kind === 'create-note') {
          return {
            note: await handleCreateNoteFromChat(request.notebookId, request.title, request.content),
          }
        }
        if (request.kind === 'create-agent-note') {
          return { note: await handleCreateAgentNoteFromChat(request.note, requestId) }
        }
        // Parte da versão mais recente entre o estado (inclui o que está sendo
        // digitado no Editor) e o banco (a keep grava direto nele).
        const local = notesRef.current.find((n) => n.id === request.noteId)
        const stored = await storage.getNote(request.noteId).catch(() => null)
        const current = stored && (!local || stored.updatedAt > local.updatedAt) ? stored : local
        if (!current) throw new Error('Note not found.')
        const note: Note = {
          ...current,
          content: appendToggleToContent(current.content, request.block),
          updatedAt: Date.now(),
        }
        // O saveNote avisa a keep, que recarrega a nota se for a aberta nela;
        // senão o autosave dela apagaria o bloco.
        if (!(await saveNote(note))) throw new Error('Failed to save note.')
        return { note }
      }),
    [handleCreateNotebookFromChat, handleCreateNoteFromChat, handleCreateAgentNoteFromChat, saveNote]
  )

  const handleOpenResponseInChat = useCallback((response: AiResponse) => {
    const linkedId = getLinkedChatConversationId(response.id)
    if (linkedId && chatConversationExists(linkedId)) {
      activateChatConversation(linkedId)
    } else {
      const cmd = response.command.trim()
      const q = response.query.trim()
      const fullCommand = q ? `${cmd} ${q}` : cmd
      const newId = createPreloadedChatConversation({
        title: fullCommand,
        userMessage: fullCommand,
        assistantMessage: response.response,
      })
      linkResponseToChatConversation(response.id, newId)
    }
    setActiveMode('chat')
  }, [])

  // ─── Chat das Anotações (aba Chat da coluna direita) ─────────────────────
  // Caderno do chat: o da nota aberta (também em "All Notes"); sem nota, o
  // caderno ativo. Sempre um caderno existente (ou null). As tasks do caderno
  // (abertas + concluídas na semana) entram no contexto efêmero, salvo se o
  // caderno estiver fora da IA.
  const chatNotebookId = activeNote?.notebookId ?? activeNotebookId
  const chatNotebook = useMemo(
    () => notebooks.find((n) => n.id === chatNotebookId) ?? null,
    [notebooks, chatNotebookId]
  )
  const chatProjectTasks = useMemo(
    () =>
      chatNotebookId === null || disabledNotebookIds.has(chatNotebookId)
        ? undefined
        : tasks
            .filter(
              (t) =>
                t.notebookId === chatNotebookId &&
                (isOpen(t) || summaryMatches('doneWeek', t, today))
            )
            .sort(compareTasks),
    [chatNotebookId, disabledNotebookIds, tasks, today]
  )

  // "Chat" de um card da aba AI (IA-03): abre o chat do caderno na própria
  // coluna, na pasta do caderno, com a pergunta e a resposta. Sem caderno,
  // segue para o modo Chat.
  const handleContinueResponseInChat = useCallback(
    (response: AiResponse) => {
      if (!chatNotebook) {
        handleOpenResponseInChat(response)
        return
      }
      const cmd = response.command.trim()
      const q = response.query.trim()
      const fullCommand = q ? `${cmd} ${q}` : cmd
      setPendingChatExchange({
        responseId: response.id,
        title: fullCommand,
        userMessage: fullCommand,
        assistantMessage: response.response,
      })
      setAiOpen(true)
      setRightTab('chat')
    },
    [chatNotebook, handleOpenResponseInChat, setRightTab]
  )
  const handleChatExchangeConsumed = useCallback(() => setPendingChatExchange(null), [])

  const handleEditorReady = useCallback((editor: TiptapEditor | null) => {
    notesEditorRef.current = editor
    setHasEditor(!!editor)
  }, [])

  const getNotesSelectionText = useCallback(() => {
    const editor = notesEditorRef.current
    if (!editor || editor.isDestroyed) return ''
    const { from, to } = editor.state.selection
    return from !== to ? editor.state.doc.textBetween(from, to, '\n') : ''
  }, [])

  const handleAskAi = useCallback(
    (text: string) => {
      setFocusMode(false)
      setAiOpen(true)
      setRightTab('chat')
      setPendingNotesQuote(text)
    },
    [setRightTab]
  )

  const handleNotesQuoteConsumed = useCallback(() => setPendingNotesQuote(null), [])

  // Abre a nota de uma marca e pede ao Editor a ação nela (`reveal` ou
  // `resolve`). A lista de marcas aberta fica: a navegação é dela.
  const requestMarkAction = useCallback(
    (note: Note, entry: NoteMarkEntry, action: 'reveal' | 'resolve') => {
      if (!note.notebookId) return
      if (marksViewOpen && (note.id !== activeId || note.notebookId !== activeNotebookId)) {
        keepMainAreaRef.current = true
      }
      handleNavigateToNote(note.notebookId, note.id, note.subjectId)
      setSelectedMark({ noteId: note.id, index: entry.index })
      setPendingNoteReveal({
        noteId: note.id,
        index: entry.index,
        text: entry.text,
        nonce: ++revealSeqRef.current,
        action,
      })
    },
    [handleNavigateToNote, marksViewOpen, activeId, activeNotebookId]
  )

  const handleSelectMark = useCallback(
    (note: Note, entry: NoteMarkEntry) => requestMarkAction(note, entry, 'reveal'),
    [requestMarkAction]
  )

  // Resolve da lista Marks: o conteúdo de antes (para o "Undo") e a marca
  // seguinte da lista, aberta quando o Editor consumir o resolve.
  const resolvedMarkRef = useRef<{ noteId: string; index: number; before: string } | null>(null)
  const nextMarkRef = useRef<{ nonce: number; hit: NoteMarkHit } | null>(null)

  const handleResolveMark = useCallback(
    (hit: NoteMarkHit, next: NoteMarkHit | null = null) => {
      resolvedMarkRef.current = { noteId: hit.note.id, index: hit.entry.index, before: hit.note.content }
      requestMarkAction(hit.note, hit.entry, 'resolve')
      // Na mesma nota, depois da resolvida, o índice cai 1 (a marca sai).
      const shifted = next && next.note.id === hit.note.id && next.entry.index > hit.entry.index
      nextMarkRef.current = next && {
        nonce: revealSeqRef.current,
        hit: shifted ? { note: next.note, entry: { ...next.entry, index: next.entry.index - 1 } } : next,
      }
    },
    [requestMarkAction]
  )

  // "Undo" do Resolve: volta o conteúdo de antes, só se a nota não mudou além
  // da marca (o histórico do Editor não serve: ele remonta na troca de nota).
  const handleUndoResolveMark = useCallback(async (): Promise<UndoResolveResult> => {
    const last = resolvedMarkRef.current
    resolvedMarkRef.current = null
    nextMarkRef.current = null
    if (!last) return 'changed'
    const current = notesRef.current.find((n) => n.id === last.noteId)
    if (!current || withoutNoteMarkTags(current.content) !== withoutNoteMarkTags(last.before)) return 'changed'
    if (!(await saveNote({ ...current, content: last.before, updatedAt: Date.now() }))) return 'failed'
    setSelectedMark({ noteId: last.noteId, index: last.index })
    return 'undone'
  }, [saveNote])

  // Pedido consumido; se era o resolve da lista (nenhum pedido depois dele),
  // abre a marca seguinte.
  const handleNoteRevealConsumed = useCallback(() => {
    setPendingNoteReveal(null)
    const next = nextMarkRef.current
    if (!next) return
    nextMarkRef.current = null
    if (next.nonce === revealSeqRef.current) handleSelectMark(next.hit.note, next.hit.entry)
  }, [handleSelectMark])

  const openMarksView = useCallback((filter: MarkLabelFilter) => {
    setMarksFilter(filter)
    setMainArea({ kind: 'marks' })
  }, [])

  const openTagView = useCallback((tag: string) => {
    setMainArea({ kind: 'tag', tag })
  }, [])

  const closeMainArea = useCallback(() => setMainArea(NOTES_AREA), [])

  // Nota aberta pela lista de uma tag: a lista fica (a navegação é dela).
  const handleOpenTaggedNote = useCallback(
    (note: Note) => {
      if (!note.notebookId) return
      if (note.id !== activeId || note.notebookId !== activeNotebookId) keepMainAreaRef.current = true
      handleNavigateToNote(note.notebookId, note.id, note.subjectId)
    },
    [handleNavigateToNote, activeId, activeNotebookId]
  )

  // "New session" do Log: nota do tipo (template e tipo aplicados) com a data de
  // hoje, no caderno da nota mais recente do tipo (sem nenhuma, o caderno
  // ativo; Calendar ou nenhum, o Quick Notes), aberta no editor com o Log ao lado.
  async function handleCreateLogNote(typeId: string) {
    const fromType = logNewNoteNotebookId(notes, typeId)
    const notebookId =
      fromType ?? (activeNotebookId && activeNotebookId !== calendarNotebookId ? activeNotebookId : await ensureInbox())
    const note = await createTypedNote(notebookId, null, typeId)
    const template = noteTypes.types.find((t) => t.id === typeId)?.template
    const dated: Note = { ...note, content: template ?? note.content, date: today, updatedAt: Date.now() }
    await saveNote(dated)
    handleOpenTaggedNote(dated)
  }

  // "List" do menu da marca e Ctrl+clique numa marca: a lista no rótulo dela,
  // com a marca destacada.
  const handleShowMarkInList = useCallback(
    (index: number, label: string | null) => {
      openMarksView(label ? { label } : null)
      const note = activeNoteRef.current
      if (note) setSelectedMark({ noteId: note.id, index })
    },
    [openMarksView]
  )

  // Clique num `==texto==` da resposta do chat (R11): procura a marca nas
  // notas, arquivadas inclusive (a IA também as vê) — texto igual (sem caixa
  // nem acento) e, sem isso, uma citação parcial. Uma marca abre a nota nela;
  // zero ou várias passam pelo seletor (uma linha por nota).
  const handleOpenMark = useCallback(
    (text: string) => {
      const wanted = normalizeSearch(text.replace(/\s+/g, ' ').trim())
      if (!wanted) return
      const hits = collectNoteMarks(notesRef.current, { includeArchived: true })
      let matches = hits.filter((h) => normalizeSearch(h.entry.text) === wanted)
      if (matches.length === 0 && wanted.length >= 4) {
        matches = hits.filter((h) => {
          const t = normalizeSearch(h.entry.text)
          return t.includes(wanted) || (t.length >= 4 && wanted.includes(t))
        })
      }
      const seen = new Set<string>()
      matches = matches.filter((h) => !seen.has(h.note.id) && !!seen.add(h.note.id))
      if (matches.length === 1) {
        handleSelectMark(matches[0].note, matches[0].entry)
        return
      }
      setMarkPicker({ text, hits: matches })
    },
    [handleSelectMark]
  )
  openMarkRef.current = handleOpenMark

  // Insere conteúdo do chat na nota (o tiptap-markdown converte o markdown
  // no insertContentAt). Linhas que começam com "/" ganham um zero-width space
  // na frente para não virarem slash command (fora de blocos de código).
  // Bloco de código entra como fence (sem o prefixo: o slash command só olha
  // parágrafos). Seleção da resposta chega como HTML e vira markdown pelo
  // serializer do editor; se falhar, vai como texto simples. Uma lista
  // inserida no fim de um item de lista do mesmo tipo continua essa lista.
  const handleInsertIntoNote = useCallback(
    (content: NoteInsert, where: 'cursor' | 'end') => {
      const editor = notesEditorRef.current
      if (!editor || editor.isDestroyed) return
      const md = (
        editor.storage as unknown as {
          markdown: {
            parser: { parse(markdown: string): string }
            serializer: { serialize(node: ProseMirrorNode): string }
          }
        }
      ).markdown
      let markdown: string
      if ('code' in content) {
        markdown = codeFence(content.code, content.language)
      } else {
        // A citação `==texto==` da IA vira texto simples: a IA não cria marcas.
        let source = stripMarkCitations('html' in content ? content.text : content.markdown)
        if ('html' in content) {
          try {
            const doc = createNodeFromContent(content.html, editor.schema, { slice: false })
            const out = doc instanceof ProseMirrorNode ? md.serializer.serialize(doc).trim() : ''
            if (out) source = out
          } catch {
            // texto simples
          }
        }
        let inFence = false
        markdown = source
          .split('\n')
          .map((line) => {
            if (/^\s*(```|~~~)/.test(line)) {
              inFence = !inFence
              return line
            }
            if (inFence || !isPotentialCommandLine(line)) return line
            return line.replace(/^(\s*)\//, '$1​/')
          })
          .join('\n')
        if (insertAsListContinuation(editor, md.parser.parse(markdown), where)) return
      }
      const pos = where === 'end' ? editor.state.doc.content.size : editor.state.selection.to
      editor.chain().focus().insertContentAt(pos, markdown).run()
    },
    []
  )

  const canInsertIntoNote = !!activeNote && hasEditor && !previewMode

  // Concluir ou pular (Skip) o onboarding: os dois ficam gravados, para ele
  // não voltar a cada abertura.
  const handleCompleteOnboarding = useCallback(() => {
    localStorage.setItem('onboarding_completed', '1')
    setOnboardingActive(false)
  }, [])

  const handleOpenSettings = useCallback(() => {
    if (onboardingActive) return
    setSettingsSection(undefined)
    setSettingsOpen(true)
  }, [onboardingActive])
  openSettingsRef.current = handleOpenSettings

  const handleOpenSettingsSection = useCallback((section: SettingsSection) => {
    if (onboardingActive) return
    setSettingsSection(section)
    setSettingsOpen(true)
  }, [onboardingActive])

  // "Open the note" do Settings › Language: vai para a nota de perfil de língua; sem
  // ela, cria uma (tag `language profile` e o template) no primeiro caderno, como o
  // "Save radar profile" faz, e abre. O Settings fecha para a nota aparecer.
  const handleOpenLanguageProfile = useCallback(
    async (input: { nativeLanguage: string; bookLanguage: string | null }): Promise<'opened' | 'no-notebook' | 'failed'> => {
      const existing = findLanguageProfile(notes, disabledNotebookIds)
      if (existing?.notebookId) {
        setSettingsOpen(false)
        handleNavigateToNote(existing.notebookId, existing.id, existing.subjectId)
        return 'opened'
      }
      // O primeiro caderno que pode receber a nota: não o Calendar, e não um com a IA
      // desligada (o professor não leria a nota de perfil dali).
      const notebook = defaultNotebooks(orderedNotebooks, disabledNotebookIds)[0]
      if (!notebook) return 'no-notebook'
      try {
        const created = await handleCreateNoteFromChat(
          notebook.id,
          'Language profile',
          buildLanguageProfileTemplate(input.nativeLanguage, input.bookLanguage),
          undefined,
          null,
          { tags: [LANGUAGE_PROFILE_TAG] },
        )
        setSettingsOpen(false)
        handleNavigateToNote(notebook.id, created.id)
        return 'opened'
      } catch (err) {
        console.error('failed to create the language profile note', err)
        return 'failed'
      }
    },
    [notes, disabledNotebookIds, orderedNotebooks, handleNavigateToNote, handleCreateNoteFromChat],
  )

  const handleNotebookReorder = useCallback((newOrder: string[]) => {
    setNotebookOrder(newOrder)
    saveOrder('monet:notebook-order', newOrder)
  }, [])

  const handleReorder = useCallback((newVisibleOrder: string[]) => {
    setNoteOrder((prev) => {
      const next = mergeOrder(prev, newVisibleOrder)
      saveNoteOrder(next)
      return next
    })
  }, [])

  // ─── Migração group → TODOS (D7) ─────────────────────────────────────────
  // Só nesta janela (main), uma vez por sessão e com tudo carregado: lê o
  // `task_group` dormente e abre o dry-run se houver o que migrar, fora das
  // linhas já resolvidas (registro no banco, que acompanha o DB). Nada é
  // gravado sem "Migrate"; o registro só é gravado depois de sucesso. "Later"
  // fecha nesta sessão.
  const [todosMigration, setTodosMigration] = useState<{
    rows: MigrationRow[]
    status: 'idle' | 'running' | 'done' | 'error'
    message: string | null
  } | null>(null)
  const todosMigrationCheckedRef = useRef(false)
  // Nova tentativa da checagem depois de uma falha na leitura (1, 2, 4 e 8 s).
  const [todosMigrationRetry, setTodosMigrationRetry] = useState(0)
  const todosTypeLoaded = noteTypes.types.some((t) => t.id === TODOS_TYPE_ID)
  useEffect(() => {
    if (todosMigrationCheckedRef.current) return
    if (!notesLoaded || !tasksLoaded || !notebooksLoaded || !todosTypeLoaded) return
    if (notesLoadFailed || tasksLoadFailed || notebooksLoadFailed) return
    todosMigrationCheckedRef.current = true
    void (async () => {
      try {
        const legacy = await storage.getLegacyTaskGroups()
        if (legacy.length === 0) return
        const done = new Set(await storage.getTodosMigrationDone())
        const rows = planTodosMigration(legacy, tasks, notesRef.current, notebooksRef.current).filter(
          (r) => !done.has(r.noteId)
        )
        if (rows.length > 0) setTodosMigration({ rows, status: 'idle', message: null })
      } catch (err) {
        // Lock transitório do cold start: reavalia na próxima mudança ou na
        // nova tentativa agendada.
        todosMigrationCheckedRef.current = false
        console.error('failed to read task groups', err)
        if (todosMigrationRetry < 4) {
          setTimeout(() => setTodosMigrationRetry((n) => n + 1), 1000 * 2 ** todosMigrationRetry)
        }
      }
    })()
  }, [notesLoaded, tasksLoaded, notebooksLoaded, todosTypeLoaded, notesLoadFailed, tasksLoadFailed, notebooksLoadFailed, tasks, todosMigrationRetry])

  // Execução, sem BEGIN/COMMIT e idempotente, por linha marcada: nota (nova,
  // com id determinístico, ou existente recebendo só as pills que faltam) →
  // tipo TODOS → um único updateTasks sobre o estado relido do banco, só nas
  // tasks ainda sem TODOS (um saveTask de estado defasado não desfaz o vínculo).
  // No fim, marcadas e desmarcadas ficam registradas no banco e não voltam.
  async function runTodosMigration(rows: MigrationRow[], skipped: MigrationRow[]) {
    setTodosMigration((m) => m && { ...m, status: 'running', message: null })
    let created = 0
    let linked = 0
    try {
      const fresh = await reloadTasks()
      if (!fresh) throw new Error('failed to load tasks')
      const byId = new Map(fresh.map((t) => [t.id, t]))
      for (const row of rows) {
        const rowTasks = row.taskIds
          .map((id) => byId.get(id))
          .filter((t): t is Task => !!t && t.parentNoteId === null)
        const stored = await storage.getNote(row.noteId)
        if (!stored) {
          if (rowTasks.length === 0) continue
          const now = Date.now()
          const note: Note = {
            id: row.noteId,
            notebookId: row.notebookId,
            subjectId: null,
            title: row.title,
            content: buildTodosContent(todosTemplate, rowTasks),
            tags: [],
            date: null,
            createdAt: now,
            updatedAt: now,
          }
          if (!(await saveNote(note))) throw new Error('failed to save note')
          setNoteOrder((prev) => {
            if (prev.includes(note.id)) return prev
            const next = [note.id, ...prev]
            saveNoteOrder(next)
            return next
          })
          created++
        } else {
          const local = notesRef.current.find((n) => n.id === row.noteId)
          const current = local && local.updatedAt >= stored.updatedAt ? local : stored
          const missing = missingPillLines(current.content, rowTasks)
          if (missing.length > 0) {
            const body = current.content.trimEnd()
            const content = `${body ? `${body}\n\n` : ''}## Tasks (migrated)\n\n${missing.join('\n')}`
            if (!(await saveNote({ ...current, content, updatedAt: Date.now() }))) throw new Error('failed to save note')
          }
        }
        if (!(await setNoteType(row.noteId, TODOS_TYPE_ID))) throw new Error('failed to set note type')
        if (rowTasks.length === 0) continue
        const ok = await updateTasks(
          rowTasks.map((t) => ({
            id: t.id,
            patch:
              t.sourceNoteId === null
                ? { parentNoteId: row.noteId, sourceNoteId: row.noteId }
                : { parentNoteId: row.noteId },
          }))
        )
        if (!ok) throw new Error('failed to save tasks')
        linked += rowTasks.length
      }
      await storage.markTodosMigrationDone([...rows, ...skipped].map((r) => r.noteId))
      setTodosMigration(
        (m) =>
          m && {
            ...m,
            status: 'done',
            message: `${created} TODOS created, ${linked} task${linked === 1 ? '' : 's'} linked.`,
          }
      )
    } catch (err) {
      console.error('TODOS migration failed', err)
      setTodosMigration(
        (m) =>
          m && {
            ...m,
            status: 'error',
            message: `Migration stopped (${err instanceof Error ? err.message : String(err)}). Nothing was lost: run it again to finish, it does not duplicate.`,
          }
      )
    }
  }

  const currentViewConfig = useMemo<TaskViewConfig>(
    () => ({
      base: tasksMainView,
      project: tasksFilter,
      summary: tasksSummaryFilter,
      text: tasksSearch,
      groupBy: tasksGroupBy,
    }),
    [tasksMainView, tasksFilter, tasksSummaryFilter, tasksSearch, tasksGroupBy]
  )
  // Visão salva "ativa" = a que coincide com o estado atual dos filtros.
  const activeSavedViewId =
    savedViews.find(
      (v) =>
        v.config.base === currentViewConfig.base &&
        v.config.project === currentViewConfig.project &&
        v.config.summary === currentViewConfig.summary &&
        v.config.text === currentViewConfig.text &&
        v.config.groupBy === currentViewConfig.groupBy
    )?.id ?? null

  function resetTasksView() {
    setTasksMainView('list')
    setTasksFilter(null)
    setTasksSummaryFilter(null)
    setTasksSearch('')
  }

  const tasksEnv: TasksEnv = {
    statuses: statusRegistry,
    onManageStatuses: () => setStatusManagerOpen(true),
    metadataDefs: metadata.defs,
    savedViews,
    currentViewConfig,
    activeSavedViewId,
    viewsError: viewsSaveError,
    onApplyView: (view) => {
      const { base, project, summary, text, groupBy } = view.config
      setTasksMainView(base)
      // Projeto/filtros removidos desde que a visão foi salva são ignorados.
      setTasksFilter(project !== null && notebooks.some((nb) => nb.id === project) ? project : null)
      setTasksSummaryFilter(
        TASK_SUMMARY_KEYS.includes(summary as TaskSummaryKey) ? (summary as TaskSummaryKey) : null
      )
      setTasksSearch(text)
      if (groupBy === 'date' || groupBy === 'project' || groupBy === 'status' || groupBy === 'todos') setTasksGroupBy(groupBy)
    },
    onSaveView: (name) => void createSavedView(name, currentViewConfig),
    onRenameView: (id, name) => void renameSavedView(id, name),
    onDeleteView: (id) => {
      if (id === activeSavedViewId) resetTasksView()
      void removeSavedView(id)
    },
    search: tasksSearch,
    onSearchChange: setTasksSearch,
    onMoveTaskToProject: (taskId, notebookId) => void moveProjectTask(taskId, { notebookId }),
    onSetProjectColor: (notebookId, color) => void setNotebookColor(notebookId, color),
    todosById,
    taskByNoteId,
    onOpenParentTask: openParentTask,
    onOpenNote: handleNoteLinkNavigation,
    onCreateTodos: createTodosNote,
  }

  // Props comuns das visões em colunas (Kanban, Projects, TODOS, Today).
  const boardProps = {
    tasks,
    notebooks: orderedNotebooks,
    todayKey: today,
    mainView: tasksMainView,
    onMainViewChange: setTasksMainView,
    filter: tasksFilter,
    onFilterChange: setTasksFilter,
    // O chip de resumo filtra o próprio board (sem trocar para a List).
    summaryFilter: tasksSummaryFilter,
    onSummaryFilterChange: setTasksSummaryFilter,
    onCreateTask: (draft: NewTaskDraft) => createNewTask(draft),
    onOpenTask: openTaskModal,
    onToggleTask: handleToggleLinkedTask,
    onUpdateTasks: (changes: TaskChanges) => void updateTasks(changes),
    onConvertPipeTitles: (list: Task[]) => void convertPipeTitles(list),
    onDeleteTasks: (ids: string[]) => void deleteProjectTasks(ids),
    checklist: taskChecklist,
  }

  // Editor da nota aberta: no slot ao lado da List ou, nas visões em quadro,
  // dentro do modal da task (TaskEditorModal).
  const noteEditor = activeNote ? (
    <RemindersProvider value={remindersContextValue}>
    <TasksProvider value={tasksContextValue}>
    <Editor
      key={activeNote.id}
      viewStateKey={activeNote.id}
      notebookName={notebooks.find((nb) => nb.id === activeNote.notebookId)?.name}
      subjectName={effectiveSubjects.find(s => s.id === activeNote.subjectId)?.name}
      originName={activeSource.originName}
      title={activeNote.title}
      onTitleChange={(title) => {
        updateActive({ title })
        // Título único: a nota-corpo dá o título da task.
        if (activeTask && title.trim()) void updateTask(activeTask.id, { title: title.trim() })
      }}
      tags={activeNote.tags}
      onTagsChange={(tags) => updateActive({ tags })}
      date={activeNote.date}
      onDateChange={activeTask ? undefined : (date) => updateActive({ date })}
      value={activeNote.content}
      onChange={(content) => updateActive({ content })}
      onCommand={runCommand}
      executedCommandTexts={executedCommandTexts}
      responses={responses}
      // `[[`: notas de todos os cadernos, as do caderno da nota primeiro.
      notebookNotes={notes.filter((n) => n.id !== activeId)}
      notebooks={notebooks}
      currentNotebookId={activeTask ? activeTask.notebookId : activeNote.notebookId}
      onNavigateToNote={handleNoteLinkNavigation}
      relatedContent={
        <RelatedContent
          key={activeNote.id}
          activeNote={activeNote}
          notes={notes}
          notebooks={notebooks}
          noteTypes={noteTypes.types}
          tasks={tasks}
          termsOnly={activeNote.notebookId === calendarNotebookId}
          // Como no Ctrl+P: troca caderno e assunto, não só a nota ativa (a
          // coluna de notas ficava no caderno anterior).
          onSelect={(id) => {
            const note = notes.find((n) => n.id === id)
            if (note?.notebookId) handleNavigateToNote(note.notebookId, id, note.subjectId)
          }}
          onSelectTask={openTaskFromPanel}
        />
      }
      isCalendarNote={activeNote.notebookId === calendarNotebookId}
      previewMode={previewMode}
      onAskAi={handleAskAi}
      onEditorReady={handleEditorReady}
      revealRequest={
        activeNote.id === pendingNoteReveal?.noteId ? pendingNoteReveal : null
      }
      onRevealConsumed={handleNoteRevealConsumed}
      onShowMarkInList={handleShowMarkInList}
      markLabels={markLabels}
      tagSuggestions={allTags}
      onOpenTag={openTagView}
      taskStatuses={taskStatuses}
      taskNotebooks={orderedNotebooks}
      suggestedTaskNotebookId={
        activeNote.notebookId && activeNote.notebookId !== calendarNotebookId
          ? activeNote.notebookId
          : INBOX_NOTEBOOK_ID
      }
      // Antes de as tasks carregarem, um item vinculado pareceria
      // "stale" e geraria task duplicada: "Add to Tasks" fica oculto.
      onCreateTasks={tasksLoaded ? (inputs, opts) =>
        createProjectTasks(
          inputs.map((i) => ({
            title: i.title,
            status: i.checked ? 'done' : 'todo',
            dueDate: opts.dueDate,
            sourceNoteId: activeNote.id,
            // Numa TODOS, a task nasce vinculada a ela (§5.2).
            parentNoteId: isTodosNote(activeNote) ? activeNote.id : null,
          })),
          opts.project
        ) : undefined
      }
      onToggleLinkedTask={handleToggleLinkedTask}
      // Com tipo, o controle do tipo fica na barra de propriedades; aqui o selo
      // "Archived" e o "+ type" da nota sem tipo.
      tagsRowSlot={(activeArchived && !activeTask) || (canTypeActive && !activeNoteType) ? (
        <>
          {activeArchived && !activeTask && (
            <ArchivedBadge onUnarchive={() => void handleSetArchived(activeNote.id, false)} />
          )}
          {canTypeActive && !activeNoteType && (
            <NoteTypePicker
              types={noteTypes.types}
              type={null}
              onChange={(typeId) => void handleSetNoteType(typeId)}
              onManage={() => setNoteTypesOpen({ focusTypeId: null })}
            />
          )}
        </>
      ) : undefined}
      // "Archive" com rótulo no cabeçalho, com ou sem tipo. Na TODOS com tasks
      // abertas, o handleSetArchived pergunta antes; o "All done · Archive" do
      // painel é só o atalho de quando tudo terminou.
      onArchive={
        canTypeActive && !activeArchived
          ? () => void handleSetArchived(activeNote.id, true)
          : undefined
      }
      topSlot={activeTask ? (
        <TaskPropertiesBar
          task={activeTask}
          notebooks={orderedNotebooks}
          statuses={statusRegistry}
          todosOptions={todosOptions}
          onOpenTodos={handleNoteLinkNavigation}
          onCreateTodos={createTodosNote}
          sourceNoteExists={
            activeTask.sourceNoteId !== null && notes.some((n) => n.id === activeTask.sourceNoteId)
          }
          sourceTitle={activeSource.sourceTitle}
          sourceIsTask={!!activeSource.originName}
          onUpdate={(patch) => void updateTask(activeTask.id, patch)}
          onMove={(project) => void moveProjectTask(activeTask.id, project)}
          onOpenSourceNote={() => {
            const parent = parentTaskOf(activeTask, taskByNoteId)
            if (parent) openParentTask(parent)
            else if (activeTask.sourceNoteId) handleNoteLinkNavigation(activeTask.sourceNoteId)
          }}
          onDelete={() => void deleteProjectTasks([activeTask.id])}
          metadataDefs={metadata.defs}
          onCreateMetadataDef={metadata.create}
          onManageMetadata={(focusId) => setMetadataManager({ focusId: focusId ?? null })}
        />
      ) : activeCalendarDay ? (
        <>
          <TrackerChips
            trackers={trackers.active}
            days={trackers.days}
            dayKey={activeCalendarDay}
            todayKey={today}
            noteTypes={noteTypes.types}
            onToggle={(id, day, on) => void trackers.setMark(id, day, on)}
            onOpenNote={handleNoteLinkNavigation}
            error={trackers.markError}
          />
          <DueTodayBlock
            tasks={tasks}
            dayKey={activeCalendarDay}
            todayKey={today}
            onOpenTask={openTask}
            onToggleTask={handleToggleLinkedTask}
          />
        </>
      ) : activeNoteType ? (
        <>
          <NotePropertiesBar
            type={activeNoteType}
            typeControl={
              <NoteTypePicker
                types={noteTypes.types}
                type={activeNoteType}
                onChange={(typeId) => void handleSetNoteType(typeId)}
                onManage={() => setNoteTypesOpen({ focusTypeId: null })}
                onEditType={() => setNoteTypesOpen({ focusTypeId: activeNoteType.id })}
                onOpenBoard={
                  boards.some((b) => b.type.id === activeNoteType.id)
                    ? () => openNoteBoard(activeNoteType.id)
                    : undefined
                }
              />
            }
            defs={typeDefs(noteTypes.defs, activeNoteType.id)}
            properties={activeNote.properties ?? {}}
            onChange={handleNotePropertyChange}
            onCreateOption={async (defId, name) => (await noteTypes.createOption(defId, name)).id}
            onInsertTemplate={handleInsertTemplate}
          />
          {isPaperType(activeNoteType) && (
            <PaperLibraryBar
              key={activeNote.id}
              noteId={activeNote.id}
              notebookId={activeNote.notebookId}
              title={activeNote.title}
              content={activeNote.content}
              authors={paperNoteAuthors(activeNote, typeDefs(noteTypes.defs, activeNoteType.id))}
              // Este editor também é o do modal "Edit note" do board: ele fecha e dá lugar à Library.
              onOpenBook={(bookId) => {
                setNoteBoardModalId(null)
                openBookInLibrary(bookId)
              }}
            />
          )}
          {activeNoteType.id === TODOS_TYPE_ID && (
            <TodosPanel
              progress={todosProgress.get(activeNote.id)}
              outside={todosOutside}
              statuses={statusRegistry}
              onOpenTask={openTask}
              onInsert={handleInsertTodosTask}
              onArchive={activeArchived ? undefined : () => void handleSetArchived(activeNote.id, true)}
            />
          )}
        </>
      ) : null}
    />
    </TasksProvider>
    </RemindersProvider>
  ) : null

  // Aba Open da coluna da direita: a nota lateral, quando aberta, ou a lista
  // das notas abertas hoje. A lateral não tem slash nem IA (como no Reader).
  const openPanel = sideNote ? (
    <SideNotePanel
      onClose={() => setSideNoteId(null)}
      onSwap={() => handleNoteLinkNavigation(sideNote.id)}
    >
      <RemindersProvider value={remindersContextValue}>
      <TasksProvider value={sideTasksContextValue}>
      <Editor
        key={sideNote.id}
        viewStateKey={sideNote.id}
        restoreFocus={false}
        notebookName={notebooks.find((nb) => nb.id === sideNote.notebookId)?.name}
        title={sideNote.title}
        onTitleChange={(title) => updateSideNote({ title })}
        tags={sideNote.tags}
        onTagsChange={(tags) => updateSideNote({ tags })}
        date={sideNote.date}
        onDateChange={(date) => updateSideNote({ date })}
        value={sideNote.content}
        onChange={(content) => updateSideNote({ content })}
        responses={sideNoteResponses}
        // `[[`: como no editor principal, notas de todos os cadernos.
        notebookNotes={notes.filter((n) => n.id !== sideNote.id)}
        notebooks={notebooks}
        currentNotebookId={sideNote.notebookId}
        onNavigateToNote={navigateFromSideNote}
        isCalendarNote={sideNote.notebookId === calendarNotebookId}
        disableSlashCommands
        disableBlockHandles
        disableRelatedTerms
        markLabels={markLabels}
        tagSuggestions={allTags}
        onOpenTag={openTagView}
        taskStatuses={taskStatuses}
        onToggleLinkedTask={handleToggleLinkedTask}
      />
      </TasksProvider>
      </RemindersProvider>
    </SideNotePanel>
  ) : (
    <OpenNotesPanel
      cards={openCards}
      activeNoteId={activeId}
      activeTaskId={activeTask?.id ?? null}
      sideNoteId={sideNoteId}
      onOpen={handleNoteLinkNavigation}
      onOpenTask={openTaskFromPanel}
      onOpenOnSide={openNoteOnSideFromList}
      onRemove={removeOpen}
      canClearAll={canClearOpen}
      onClearAll={() => clearOpen(openKeep)}
      canUndoClear={canUndoClearOpen}
      onUndoClear={undoClearOpen}
    />
  )

  // Banner de erros: mostra todos (sem repetir). Falha de gravação (risco de
  // perder dado) fica em vermelho. Dismiss limpa os erros de ação e esconde os
  // de gravação até aparecer um erro novo.
  const saveErrors = [
    noteSaveError, notebookSaveError, subjectSaveError, tasksSaveError,
    statusSaveError, metadata.saveError, noteTypes.saveError,
  ].filter((e): e is string => !!e)
  const bannerErrors = [...new Set([structureError, taskCreateError, ...saveErrors].filter((e): e is string => !!e))]
  const bannerKey = bannerErrors.join('\n')
  const showErrorBanner = bannerErrors.length > 0 && bannerKey !== dismissedBannerKey
  // Sem erros, o Dismiss deixa de valer: a mesma falha, se voltar, é nova.
  useEffect(() => {
    if (!bannerKey) setDismissedBannerKey('')
  }, [bannerKey])

  // Cabeçalho da coluna de notas: de onde vêm as notas listadas.
  const headingNotebook = activeNotebookId ? notebooks.find((nb) => nb.id === activeNotebookId) : undefined
  const headingSubject = activeSubjectId ? columnSubjects.find((s) => s.id === activeSubjectId) : undefined
  const notesHeading = !activeNotebookId
    ? 'All notes'
    : [headingNotebook?.name.trim() || 'Notebook', headingSubject?.name.trim()].filter(Boolean).join(' / ')
  const dismissErrorBanner = () => {
    setStructureError(null)
    setTaskCreateError(null)
    setDismissedBannerKey([...new Set(saveErrors)].join('\n'))
  }

  // Retry do card de IA: o comando roda de novo no mesmo card e com o mesmo id,
  // que a linha do /comando conhece (o Enter na linha verde não roda de novo).
  // Card parado ainda no preparo (sem modelo): o preparo dele pode não ter
  // terminado e o useAi descarta esse id, então o card sai e o id é novo.
  async function handleRetryResponse(r: AiResponse) {
    if (r.status === 'interrupted' && r.response.trim()) {
      const ok = await confirm('Replace the partial response?', { title: 'Retry', confirmLabel: 'Replace' })
      if (!ok) return
    }
    unlinkResponseFromChat(r.id)
    if (r.status === 'interrupted' && !r.model) {
      removeResponse(r.id)
      void runCommand({ cmd: r.command, query: r.query, commandId: nanoid() })
      return
    }
    void runCommand({ cmd: r.command, query: r.query, commandId: r.id })
  }

  return (
    <TasksEnvProvider value={tasksEnv}>
    <div className="app">
      <Toolbar
        activeMode={activeMode}
        onSetMode={handleSetMode}
        search={search}
        onSearchChange={setSearch}
        onOpenSearch={() => setSearchPaletteOpen(true)}
        onExport={handleExport}
        hasNote={!!activeNote}
        exportSuccess={exportSuccess}
        aiOpen={aiOpen && !focusMode}
        onToggleAi={handleTogglePanel}
        focusMode={focusMode}
        onToggleFocus={() => setFocusMode((v) => !v)}
        previewMode={previewMode}
        onTogglePreview={() => setPreviewMode((v) => !v)}
        mincerBusy={mincerJob.activeItemId !== null}
        mincerRecordingStartedAt={mincerJob.recording ? (mincerJob.recordingStartedAt ?? Date.now()) : null}
        mincerUnseen={mincerJob.unseenCount > 0}
        mincerAttention={mincerJob.attentionCount}
      />
      {showErrorBanner && (
        <div className={saveErrors.length > 0 ? 'saveErrorBanner danger' : 'saveErrorBanner'} role="alert">
          <ul className="saveErrorList">
            {bannerErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          <button type="button" className="saveErrorDismiss" onClick={dismissErrorBanner} title="Dismiss these errors">
            <XIcon size={11} aria-hidden />
            Dismiss
          </button>
        </div>
      )}
      {activeMode === 'mincer' ? (
        <div className="workspace">
          <Mincer
            job={mincerJob}
            missingApiKey={apiKeyChecked && !hasApiKey}
            onOpenSettings={handleOpenSettingsSection}
            notebooks={orderedNotebooks}
            notes={notes}
            onCreateNotebook={handleCreateNotebookFromChat}
            onCreateNote={handleCreateNoteFromChat}
            onSaveNote={async (note) => {
              if (!(await saveNote(note))) throw new Error('Failed to save note.')
            }}
            onNavigateToNote={handleNavigateToNote}
            onOpenChat={() => setActiveMode('chat')}
            onOpenLibrary={() => setActiveMode('library')}
            onOpenBook={openBookInLibrary}
          />
        </div>
      ) : activeMode === 'library' ? (
        <div className="workspace">
          <Library
            key={libraryNonce}
            notebooks={orderedNotebooks}
            notes={notes}
            noteTypes={noteTypes.types}
            onCreateNotebook={handleCreateNotebookFromChat}
            onCreateNote={handleCreateNoteFromChat}
            onSaveNote={async (note) => {
              if (!(await saveNote(note))) throw new Error('Failed to save note.')
            }}
            onOpenSettings={handleOpenSettings}
            onOpenSettingsSection={handleOpenSettingsSection}
            mincerRecording={mincerJob.recording}
            disabledNotebookIds={disabledNotebookIds}
            videoStudy={videoStudy}
            missingApiKey={apiKeyChecked && !hasApiKey}
          />
        </div>
      ) : activeMode === 'chat' ? (
        <div className="workspace">
          <ChatPanel
            models={models}
            modelsLoading={modelsLoading}
            modelsError={modelsError}
            onOpenSettings={(section) => (section ? handleOpenSettingsSection(section) : handleOpenSettings())}
            notebooks={orderedNotebooks}
            notes={notes}
            onCreateNotebook={handleCreateNotebookFromChat}
            onCreateNote={handleCreateNoteFromChat}
            onCreateAgentNote={handleCreateAgentNoteFromChat}
            onSaveNote={async (note) => {
              if (!(await saveNote(note))) throw new Error('Failed to save note.')
            }}
            onNavigateToNote={handleNavigateToNote}
            onOpenBook={openBookInLibrary}
            onOpenReadingList={openReadingList}
            tasks={tasks}
            todayKey={today}
            taskChecklist={taskChecklist}
            disabledNotebookIds={disabledNotebookIds}
            onOpenMark={handleOpenMark}
          />
        </div>
      ) : (
      <div className="workspace">
        {!focusMode && <NotebookList
          notebooks={orderedNotebooks}
          activeId={activeNotebookId}
          onSelect={(id) => {
            setMainArea(NOTES_AREA)
            setActiveSubjectId(null)
            if (id === calendarNotebookId) {
              void handleCalendarDayClick(new Date(), true)
            } else {
              setActiveNotebookId(id)
              const notebookNotes = applyOrder(
                notes.filter((n) => n.notebookId === id && !isTaskBodyNote(n) && !n.archivedAt),
                noteOrder
              )
              autoOpenNote(notebookNotes[0]?.id ?? null)
            }
          }}
          onCreate={(name) => void handleCreateNotebook(name)}
          onDelete={handleDeleteNotebook}
          onMoveNotebook={handleMoveNotebook}
          onRename={handleRenameNotebook}
          onOpenDocuments={(id) => {
            setActiveNotebookId(id)
            setDocumentsModalNotebookId(id)
          }}
          onOpenKnowledgeBase={() => setKbOpen(true)}
          kbFolderErrors={kbFolderErrors}
          notebooksWithDocs={notebooksWithDocs}
          quickNotesCount={quickNotesStats.count}
          quickNotesOldestAt={quickNotesStats.oldestAt}
          onNewQuickNote={() => void handleQuickNote()}
          tags={tagSummary}
          activeTag={tagViewTag}
          onOpenTag={openTagView}
          onCloseTags={closeMainArea}
          markSummary={markSummary}
          marksActive={marksViewOpen}
          marksFilter={marksFilter}
          onOpenMarks={openMarksView}
          onCloseMarks={closeMainArea}
          boards={boards.map((b) => ({ type: b.type, columnName: b.board.column.name, count: b.count }))}
          activeBoardTypeId={noteBoardTypeId}
          onOpenBoard={openNoteBoard}
          onCloseBoard={closeMainArea}
          onSetUpBoard={() => setNoteTypesOpen({ focusTypeId: null, board: true })}
          logs={logs.map((l) => ({ type: l.type, count: l.count }))}
          activeLogTypeId={noteLogTypeId}
          onOpenLog={openNoteLog}
          onCloseLog={closeMainArea}
          onOpenSettings={handleOpenSettings}
          calendarNotebookId={calendarNotebookId}
          tasksActive={tasksViewOpen}
          taskProgress={taskProgress}
          onOpenTasks={() => {
            setTasksFilter(null)
            setTasksSummaryFilter(null)
            setMainArea({ kind: 'tasks' })
          }}
          width={effectiveNotebookWidth}
          collapsed={notebookCollapsed}
          onToggleCollapsed={() => setNotebookCollapsed((v) => !v)}
          onWidthChange={setNotebookWidth}
          onReorder={handleNotebookReorder}
          subjects={columnSubjects}
          activeSubjectId={activeSubjectId}
          onSelectSubject={handleSelectSubject}
          onCreateSubject={(name) => void handleCreateSubject(name)}
          onDeleteSubject={(id) => void handleDeleteSubject(id)}
          onTurnSubjectIntoNotebook={handleTurnSubjectIntoNotebook}
          onRenameSubject={handleRenameSubject}
          onReorderSubjects={handleReorderSubjects}
        />}
        {noteBoardOpen && activeBoard ? (
          <NoteBoard
            type={activeBoard.type}
            board={activeBoard.board}
            typeDefs={typeDefs(noteTypes.defs, activeBoard.type.id)}
            notes={notes}
            notebooks={orderedNotebooks}
            taskProgress={todosProgress}
            onSetProperties={setNoteProperties}
            onCreateNote={(notebookId, properties) =>
              void handleCreateBoardNote(activeBoard.type.id, notebookId, properties)
            }
            onOpenNote={openBoardNote}
            onOpenInNotebook={openBoardNoteInNotebook}
            onOpenSettings={() => setNoteTypesOpen({ focusTypeId: activeBoard.type.id, board: true })}
            onExportCsv={(fileName, content) => invoke<boolean>('export_csv', { defaultName: fileName, content })}
          />
        ) : tasksBoardOpen && tasksMainView === 'review' ? (
          <WeeklyReview
            tasks={tasks}
            notebooks={orderedNotebooks}
            todayKey={today}
            mainView={tasksMainView}
            onMainViewChange={setTasksMainView}
            filter={tasksFilter}
            onFilterChange={setTasksFilter}
            onSummaryFilterChange={(key) => {
              setTasksSummaryFilter(key)
              setTasksMainView('list')
            }}
            onCreateTask={(draft) => createNewTask(draft)}
            onConvertPipeTitles={(list) => void convertPipeTitles(list)}
            onOpenTask={openTaskModal}
            onToggleTask={handleToggleLinkedTask}
            onUpdateTasks={(changes) => void updateTasks(changes)}
            onDeleteTasks={(ids) => void deleteProjectTasks(ids)}
            checklist={taskChecklist}
            onSaveReview={saveWeeklyReview}
          />
        ) : tasksBoardOpen && tasksMainView === 'kanban' ? (
          <KanbanBoard {...boardProps} />
        ) : tasksBoardOpen && tasksMainView === 'projects' ? (
          <ProjectsBoard {...boardProps} />
        ) : tasksBoardOpen && tasksMainView === 'todos' ? (
          <TodosBoard {...boardProps} />
        ) : tasksBoardOpen && tasksMainView === 'plan' ? (
          <TodayBoard {...boardProps} />
        ) : tasksBoardOpen && tasksMainView === 'month' ? (
          <MonthBoard {...boardProps} />
        ) : tasksBoardOpen && tasksMainView === 'deadlines' ? (
          <DeadlinesBoard {...boardProps} />
        ) : tasksBoardOpen ? (
          <WeekBoard
            tasks={tasks}
            notebooks={orderedNotebooks}
            todayKey={today}
            mainView={tasksMainView}
            onMainViewChange={setTasksMainView}
            filter={tasksFilter}
            onFilterChange={setTasksFilter}
            summaryFilter={tasksSummaryFilter}
            onSummaryFilterChange={setTasksSummaryFilter}
            onCreateTask={(draft) => createNewTask(draft)}
            onOpenTask={openTaskModal}
            onToggleTask={handleToggleLinkedTask}
            onUpdateTasks={(changes) => void updateTasks(changes)}
            onConvertPipeTitles={(list) => void convertPipeTitles(list)}
            onDeleteTasks={(ids) => void deleteProjectTasks(ids)}
            checklist={taskChecklist}
          />
        ) : !focusMode && (tasksViewOpen ? (
          <TasksView
            tasks={tasks}
            notebooks={orderedNotebooks}
            todayKey={today}
            mainView={tasksMainView}
            onMainViewChange={setTasksMainView}
            width={columnWidth}
            wide={notebookCollapsed}
            onWidthChange={setColumnWidth}
            filter={tasksFilter}
            onFilterChange={setTasksFilter}
            summaryFilter={tasksSummaryFilter}
            onSummaryFilterChange={setTasksSummaryFilter}
            groupBy={tasksGroupBy}
            onGroupByChange={setTasksGroupBy}
            onConvertPipeTitles={(list) => void convertPipeTitles(list)}
            selectedTaskId={activeTask?.id ?? null}
            onSelectTask={(task) => void selectTask(task)}
            onCreateTask={async (draft) => {
              const task = await createNewTask(draft)
              if (task?.noteId) showTaskNote(task.noteId)
              return task
            }}
            onToggleTask={handleToggleLinkedTask}
            onUpdateTasks={(changes) => void updateTasks(changes)}
            onDeleteTasks={(ids) => void deleteProjectTasks(ids)}
            checklist={taskChecklist}
          />
        ) : activeLog ? (
          <NoteLog
            type={activeLog.type}
            resolved={activeLog.log}
            typeDefs={typeDefs(noteTypes.defs, activeLog.type.id)}
            notes={notes}
            notebooks={orderedNotebooks}
            todayKey={today}
            activeNoteId={activeId}
            onOpenNote={handleOpenTaggedNote}
            onOpenSettings={() => setNoteTypesOpen({ focusTypeId: activeLog.type.id, log: true })}
            onNewSession={() => void handleCreateLogNote(activeLog.type.id)}
            onClose={closeMainArea}
            width={effectiveSidebarWidth}
            wide={notebookCollapsed}
            onWidthChange={setColumnWidth}
          />
        ) : marksViewOpen ? (
          <MarksView
            hits={allMarkHits}
            summary={markSummary}
            notebooks={orderedNotebooks}
            noteTypes={noteTypes.types}
            filter={marksFilter}
            onFilterChange={setMarksFilter}
            selected={selectedMark}
            onSelect={(hit) => handleSelectMark(hit.note, hit.entry)}
            onResolve={handleResolveMark}
            onUndoResolve={handleUndoResolveMark}
            onClose={closeMainArea}
            width={effectiveSidebarWidth}
            wide={notebookCollapsed}
            onWidthChange={setColumnWidth}
          />
        ) : tagViewTag !== null ? (
          <TagView
            notes={notes}
            notebooks={orderedNotebooks}
            noteTypes={noteTypes.types}
            tags={tagSummary}
            tag={tagViewTag}
            onSelectTag={openTagView}
            activeNoteId={activeId}
            onOpenNote={handleOpenTaggedNote}
            onClose={closeMainArea}
            width={effectiveSidebarWidth}
            wide={notebookCollapsed}
            onWidthChange={setColumnWidth}
          />
        ) : activeNotebookId === calendarNotebookId ? (
          <CalendarView
            notes={notes.filter((n) => n.notebookId === calendarNotebookId)}
            datedNotes={notes.filter((n) => !!n.date)}
            notebooks={notebooks}
            noteTypes={noteTypes.types}
            recentlyActiveNotes={notes.filter((n) => !isTaskBodyNote(n))}
            onDayClick={handleCalendarDayClick}
            onNoteClick={(noteId) => {
              const note = notes.find((n) => n.id === noteId)
              if (!note) return
              if (note.notebookId) setActiveNotebookId(note.notebookId)
              setActiveId(noteId)
            }}
            width={effectiveSidebarWidth}
            wide={notebookCollapsed}
            collapsed={sidebarCollapsed}
            onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
            onWidthChange={setColumnWidth}
            tasks={tasks}
            todayKey={today}
            onToggleTaskDone={handleToggleLinkedTask}
            onCreateTask={(scheduledDate, title, project) =>
              void createProjectTasks([{ title, scheduledDate }], project).then(([task]) => {
                if (task?.noteId) setActiveId(task.noteId)
              })
            }
            onOpenTask={openTask}
            trackers={trackers.active}
            trackerDays={trackers.days}
            onToggleTrackerDay={(id, day, on) => void trackers.setMark(id, day, on)}
            onOpenTrackerNote={handleNoteLinkNavigation}
            onManageTrackers={() => {
              trackers.clearErrors()
              setTrackersOpen(true)
            }}
            trackersLoadFailed={trackers.loadFailed}
            trackersLoaded={trackers.loaded}
            onRetryTrackers={trackers.reload}
            trackerError={trackers.markError}
          />
        ) : (
          <Sidebar
            notes={visibleNotes}
            archivedNotes={archivedNotes}
            onSetArchived={(id, archived) => void handleSetArchived(id, archived)}
            activeId={activeId}
            notebookSelected={activeNotebookId !== null}
            heading={notesHeading}
            filterText={search}
            onClearFilter={() => setSearch('')}
            onSelect={setActiveId}
            onCreate={activeNotebookId ? () => void handleCreateNote() : () => void handleQuickNote()}
            noteTypes={noteTypes.types}
            onCreateTyped={(typeId) => void handleCreateNote(typeId)}
            noteDefs={noteTypes.defs}
            todosProgress={todosProgress}
            todosTaskCount={todosTaskCount}
            typeFilterOptions={typeFilterOptions}
            typeFilter={activeTypeFilter}
            onTypeFilterChange={setNoteTypeFilter}
            subjectFilterOptions={activeNotebookId ? columnSubjects : []}
            subjectFilter={activeSubjectId}
            onSubjectFilterChange={handleSelectSubject}
            sort={noteSort}
            onSortChange={setNoteSort}
            groupByType={groupByType}
            onGroupByTypeChange={setGroupByType}
            groupScope={activeNotebookId ?? ALL_NOTES_SCOPE}
            onReorderTypes={() => setNoteTypesOpen({ focusTypeId: null, reorder: true })}
            onDelete={handleDeleteNote}
            onReorder={handleReorder}
            onMerge={handleMergeNotes}
            notebooks={orderedNotebooks}
            onMoveNote={handleMoveNote}
            width={effectiveSidebarWidth}
            wide={notebookCollapsed}
            collapsed={sidebarCollapsed}
            onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
            onWidthChange={setColumnWidth}
            subjectsFor={subjectsForNotebook}
            onAssignSubject={handleAssignNoteToSubject}
            tasksSection={activeNotebookId !== null && tasksLoaded ? (
              <NotebookTasksSection
                notebookId={activeNotebookId}
                tasks={tasks}
                notebooks={orderedNotebooks}
                todayKey={today}
                checklist={taskChecklist}
                onOpenTask={(task) => void selectTask(task)}
                onToggleTask={handleToggleLinkedTask}
                onCreateTask={async (draft) => {
                  await createNewTask(draft)
                }}
                onShowAll={() => openNotebookTasks(activeNotebookId)}
                defaultTodosNoteId={
                  isTodosNote(activeNote) && activeNote?.notebookId === activeNotebookId ? activeNote.id : null
                }
              />
            ) : undefined}
          />
        ))}
        {fullAreaOpen ? null : noteEditor ?? (
          <EmptyEditor
            hasNotebook={activeNotebookId !== null}
            onCreate={() => void handleCreateNote()}
            hasNotebooks={notebooks.some((nb) => nb.id !== calendarNotebookId && nb.id !== INBOX_NOTEBOOK_ID)}
            onCreateNotebook={(name) => void handleCreateNotebook(name)}
          />
        )}
        <AiPanel
          open={aiOpen && !focusMode}
          noteId={activeId}
          responses={responses}
          hasApiKey={hasApiKey}
          apiKeyChecked={apiKeyChecked}
          modelsLoading={modelsLoading}
          modelsError={modelsError}
          models={models}
          modelId={modelId}
          onModelChange={setModelId}
          onOpenSettings={handleOpenSettings}
          onDeleteResponse={(id) => {
            removeResponse(id)
            unlinkResponseFromChat(id)
          }}
          onRetryResponse={(r) => void handleRetryResponse(r)}
          onStopResponse={stopResponse}
          onOpenSettingsSection={handleOpenSettingsSection}
          openNoteContent={activeNote?.content ?? ''}
          blockNoteTitle={(id) => {
            const holder = notes.find((n) => n.content.includes(`data-cmd="${id}"`))
            return holder ? holder.title.trim() || 'Untitled' : null
          }}
          onOpenInChat={handleContinueResponseInChat}
          activeTab={rightTab}
          onTabChange={setRightTab}
          openPanel={openPanel}
          sideNoteOpen={!!sideNote}
          chatPanel={
            <NotesChatPanel
              notebook={chatNotebook}
              activeNote={activeNote}
              describeNote={describeNoteForAi}
              projectTasks={chatProjectTasks}
              todayKey={today}
              taskChecklist={taskChecklist}
              resolveNoteTitle={resolveAiNoteTitle}
              isNoteArchived={isNoteArchived}
              resolveNoteContent={resolveAiNoteContent}
              tasks={tasks}
              notebooks={orderedNotebooks}
              getSelectionText={getNotesSelectionText}
              visible={aiOpen && !focusMode && rightTab === 'chat'}
              pendingQuote={pendingNotesQuote}
              onPendingQuoteConsumed={handleNotesQuoteConsumed}
              pendingExchange={pendingChatExchange}
              onPendingExchangeConsumed={handleChatExchangeConsumed}
              onOpenSettings={handleOpenSettings}
              onOpenSettingsSection={handleOpenSettingsSection}
              canInsert={canInsertIntoNote}
              onInsertIntoNote={handleInsertIntoNote}
              onOpenMark={handleOpenMark}
              notes={notes}
              onCreateAgentNote={handleCreateAgentNoteFromChat}
              onNavigateToNote={handleNavigateToNote}
              onOpenBook={openBookInLibrary}
              onOpenReadingList={openReadingList}
            />
          }
        />
      </div>
      )}
      <SettingsModal
        open={settingsOpen && !onboardingActive}
        initialSection={settingsSection}
        onClose={() => setSettingsOpen(false)}
        onApiKeyChanged={handleApiKeyChanged}
        onUpdateFound={handleUpdateFound}
        onOpenLanguageProfile={handleOpenLanguageProfile}
      />
      {updateDialog && (
        <UpdaterDialog
          update={updateDialog.update}
          mandatory={updateDialog.mandatory}
          autoStart={updateDialog.autoStart}
          onLater={() => {}}
          onSkip={(version) => setSkippedVersion(version)}
          onClose={() => setUpdateDialog(null)}
        />
      )}
      <DocumentsModal
        open={documentsModalNotebookId !== null}
        notebookId={documentsModalNotebookId}
        notebookName={
          notebooks.find((n) => n.id === documentsModalNotebookId)?.name ?? ''
        }
        onClose={() => { setDocumentsModalNotebookId(null); void refreshNotebooksWithDocs() }}
        onOpenKnowledgeBase={() => { setDocumentsModalNotebookId(null); setKbOpen(true) }}
        notesIndexEnabled={
          documentsModalNotebookId !== null && !disabledNotebookIds.has(documentsModalNotebookId)
        }
        onToggleNotesIndex={async (enabled) => {
          if (documentsModalNotebookId) await setNotebookIndexEnabled(documentsModalNotebookId, enabled)
        }}
      />
      <KnowledgeBaseModal
        open={kbOpen}
        onClose={() => { setKbOpen(false); void refreshNotebooksWithDocs() }}
        onFolderErrorsChange={setKbFolderErrors}
        hasApiKey={hasApiKey}
        onOpenSettings={() => { setKbOpen(false); void refreshNotebooksWithDocs(); handleOpenSettingsSection('openrouter') }}
        notebooks={orderedNotebooks}
        activeNotebookId={activeNotebookId}
      />
      {onboardingActive && (
        <Onboarding
          onComplete={handleCompleteOnboarding}
          onSkip={handleCompleteOnboarding}
          onApiKeyChanged={handleApiKeyChanged}
        />
      )}
      <SearchPalette
        open={searchPaletteOpen}
        onClose={() => setSearchPaletteOpen(false)}
        onSelectNote={(notebookId, noteId, subjectId) => {
          handleNavigateToNote(notebookId, noteId, subjectId)
          setSearchPaletteOpen(false)
        }}
        onOpenNoteOnSide={
          activeMode === 'notebook' && activeId
            ? (noteId) => {
                if (!openNoteOnSide(noteId, { focusMain: true })) handleNoteLinkNavigation(noteId)
              }
            : undefined
        }
        onSelectMark={handleSelectMark}
        onSelectNotebook={(notebookId) => {
          setActiveMode('notebook')
          setActiveNotebookId(notebookId)
          setActiveSubjectId(null)
          setActiveId(null)
          setSearch('')
          setSearchPaletteOpen(false)
        }}
        onSelectTask={(taskId) => {
          openTask(taskId)
          setSearchPaletteOpen(false)
        }}
        notebooks={notebooks}
        notes={notes}
        noteTypes={noteTypes.types}
        tags={allTags}
        markLabels={markLabels}
        tasks={tasks}
        todosById={todosById}
        statuses={statusRegistry}
        hasApiKey={hasApiKey}
        disabledNotebookIds={disabledNotebookIds}
        noteDefs={noteTypes.defs}
        recentNoteIds={recentOpenedNoteIds}
        newNoteNotebookId={
          activeNotebookId && activeNotebookId !== calendarNotebookId ? activeNotebookId : INBOX_NOTEBOOK_ID
        }
        onCreateNote={(title, target) => void handleCreateNoteFromSearch(title, target)}
      />
      <MarkNotePicker
        open={markPicker !== null}
        text={markPicker?.text ?? ''}
        hits={markPicker?.hits ?? []}
        notebooks={notebooks}
        onClose={() => setMarkPicker(null)}
        onSelect={(hit) => {
          setMarkPicker(null)
          handleSelectMark(hit.note, hit.entry)
        }}
      />
      {tasksBoardOpen && activeTask?.id === taskModalId && noteEditor && (
        <TaskEditorModal onClose={() => setTaskModalId(null)}>{noteEditor}</TaskEditorModal>
      )}
      {noteBoardOpen && noteBoardModalId !== null && noteBoardModalId === activeId && noteEditor && activeNote && (
        <TaskEditorModal
          ariaLabel="Edit note"
          onClose={() => setNoteBoardModalId(null)}
          footer={
            <NoteBoardModalNav
              position={boardModalNav?.position ?? null}
              total={boardModalNav?.total ?? 0}
              onPrev={boardPrevNote ? () => openBoardNote(boardPrevNote) : undefined}
              onNext={boardNextNote ? () => openBoardNote(boardNextNote) : undefined}
              onOpenInNotebook={() => openBoardNoteInNotebook(activeNote)}
            />
          }
        >
          {noteEditor}
        </TaskEditorModal>
      )}
      {noteTaskModalTask && (
        <TaskEditorModal onClose={() => setNoteTaskModalId(null)}>
          <TaskModalEditor
            task={noteTaskModalTask}
            note={noteTaskModalNote}
            notebookName={notebooks.find((nb) => nb.id === noteTaskModalNote?.notebookId)?.name}
            subjectName={noteTaskModalNote?.subjectId ? TASKS_SUBJECT_NAME : undefined}
            previewMode={previewMode}
            onNoteChange={updateModalNote}
            onAddBodyNote={addBodyNoteToModalTask}
            onUpdate={(patch) => void updateTask(noteTaskModalTask.id, patch)}
            onMove={(project) => void moveProjectTask(noteTaskModalTask.id, project)}
            onCreateTasks={(inputs, opts) =>
              createProjectTasks(
                inputs.map((i) => ({
                  title: i.title,
                  status: i.checked ? 'done' : 'todo',
                  dueDate: opts.dueDate,
                  sourceNoteId: noteTaskModalNote?.id ?? null,
                  parentNoteId: null,
                })),
                opts.project
              )
            }
            onToggleLinkedTask={handleToggleLinkedTask}
            taskStatuses={taskStatuses}
            notebooks={orderedNotebooks}
            statuses={statusRegistry}
            markLabels={markLabels}
            tagSuggestions={allTags}
            todosOptions={todosOptions}
            metadataDefs={metadata.defs}
            onCreateMetadataDef={metadata.create}
            onManageMetadata={(focusId) => setMetadataManager({ focusId: focusId ?? null })}
            sourceNoteExists={
              noteTaskModalTask.sourceNoteId !== null &&
              notes.some((n) => n.id === noteTaskModalTask.sourceNoteId)
            }
            sourceTitle={modalSource.sourceTitle}
            originName={modalSource.originName}
            onOpenSourceNote={() => {
              setNoteTaskModalId(null)
              if (noteTaskModalTask?.sourceNoteId) {
                handleNoteLinkNavigation(noteTaskModalTask.sourceNoteId)
              }
            }}
            onOpenTodos={(todoNoteId) => {
              setNoteTaskModalId(null)
              handleNoteLinkNavigation(todoNoteId)
            }}
            onCreateTodos={createTodosNote}
            onDelete={() => noteTaskModalTask && void deleteProjectTasks([noteTaskModalTask.id])}
            suggestedTaskNotebookId={
              noteTaskModalNote?.notebookId && noteTaskModalNote.notebookId !== calendarNotebookId
                ? noteTaskModalNote.notebookId
                : INBOX_NOTEBOOK_ID
            }
            tasksContext={modalTasksContext}
          />
        </TaskEditorModal>
      )}
      <StatusManagerModal
        open={statusManagerOpen}
        onClose={() => setStatusManagerOpen(false)}
        statuses={statusRegistry}
        tasks={tasks}
        onCreate={createStatus}
        onRename={(id, name) => void renameStatus(id, name)}
        onUpdate={(id, change) => void updateStatus(id, change)}
        onRemove={(id) => void removeStatus(id)}
        onReorder={(openIds) => void reorderStatuses(openIds)}
      />
      <MetadataManagerModal
        open={metadataManager !== null}
        onClose={() => setMetadataManager(null)}
        focusId={metadataManager?.focusId}
        defs={metadata.defs}
        tasks={tasks}
        onRename={metadata.rename}
        onRemove={(id) => void metadata.remove(id)}
        onReorder={(ids) => void metadata.reorderTaskDefs(ids)}
      />
      {noteTypesOpen && (
        <NoteTypesModal
          onClose={() => setNoteTypesOpen(null)}
          focusTypeId={noteTypesOpen.focusTypeId}
          reorder={noteTypesOpen.reorder}
          focusBoard={noteTypesOpen.board}
          focusLog={noteTypesOpen.log}
          registry={noteTypes}
          notes={notes}
          trackers={trackers.trackers}
          onOpenBoard={(id) => {
            setNoteTypesOpen(null)
            openNoteBoard(id)
          }}
          onOpenLog={(id) => {
            setNoteTypesOpen(null)
            openNoteLog(id)
          }}
        />
      )}
      {trackersOpen && (
        <TrackersModal
          registry={trackers}
          noteTypes={noteTypes.types}
          onTypesChanged={() => noteTypes.reload()}
          onOpenLog={(id) => {
            setTrackersOpen(false)
            openNoteLog(id)
          }}
          onClose={() => setTrackersOpen(false)}
        />
      )}
      {todosMigration && (
        <TodosMigrationModal
          rows={todosMigration.rows}
          status={todosMigration.status}
          message={todosMigration.message}
          onMigrate={(rows, skipped) => void runTodosMigration(rows, skipped)}
          onClose={() => setTodosMigration(null)}
        />
      )}
      {shortcutsOpen && <ShortcutsOverlay onClose={() => setShortcutsOpen(false)} />}
      {notice && <ShellToast notice={notice} onDismiss={dismissNotice} />}
      {confirmModal}
    </div>
    </TasksEnvProvider>
  )
}

export default App
