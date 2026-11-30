import { EditorContent, useEditor } from '@tiptap/react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { Archive, CalendarBlank, Tag, X } from '@phosphor-icons/react'
import { nanoid } from 'nanoid'
import type { Editor as TiptapEditor } from '@tiptap/core'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { getWeekdayName, parseCalendarTitle } from '../../lib/calendar'
import { findClosestHeading, parseHeadings, type Heading } from '../../lib/headingParser'
import { attachSpellCheckEnforcer } from '../../lib/spellcheck'
import { HeadingNavigator } from '../HeadingNavigator/HeadingNavigator'
import { attachNoteImageOpener, useImageViewer } from '../ImageViewer/ImageViewer'
import styles from './Editor.module.css'
import { FormattingToolbar } from './FormattingToolbar'
import { InsertMenu } from './InsertMenu'
import { LinkPopover, openLink, type LinkPopoverState } from './LinkPopover'
import { anchorFromCoords, type PopoverAnchor } from './anchoredPosition'
import { CommandAutocomplete, type AutocompleteState } from './CommandAutocomplete'
import {
  CommandExtension,
  canRunAgain,
  commandPluginKey,
  getCurrentCommandLine,
} from './CommandExtension'
import { buildBaseExtensions } from './extensions'
import { getEditorViewState, setEditorViewState } from './editorViewState'
import { PreviewMode, setPreviewMode } from './PreviewMode'
import { EditorResponsesProvider } from './EditorResponsesContext'
import { EditorNotesProvider } from './EditorNotesContext'
import { NotePicker } from './NotePicker'
import { TimePicker } from './TimePicker'
import { AddTaskPopover } from './AddTaskPopover'
import {
  findEligibleTaskItems,
  taskStatusPluginKey,
  type EligibleTaskItem,
  type TaskStatusStorage,
} from './TaskStatus'
import { SearchInNote } from './SearchInNote'
import { SearchHighlight } from './SearchHighlight'
import { NoteMarkMenu, NOTE_MARK_MENU_OPEN } from './NoteMarkMenu'
import {
  noteMarkElement,
  noteMarkRunAt,
  noteMarkRunIndex,
  noteMarkRunText,
  noteMarkRuns,
  removeNoteMarkRun,
} from './NoteMark'
import { BlockGutter } from './BlockGutter'
import { BlockHandle } from './BlockHandle'
import { getCommandSuggestions } from './commandParser'
import { DIAGRAM_COMMAND, TASKS_COMMAND, findCommand } from '../../lib/commands'
import { MERMAID_LANGUAGE } from './MermaidCodeBlock'
import type {
  AiResponse,
  CommandExecutionRequest,
  Note,
  Notebook,
  Task,
  TaskStatus,
} from '../../types'
import { normalizeName, type ProjectChoice } from '../../lib/tasks'

export interface EditorProps {
  notebookName?: string
  subjectName?: string
  // Task pai, quando a nota é a nota-corpo de uma subtask (`› pai` no cabeçalho).
  originName?: string
  title: string
  onTitleChange: (value: string) => void
  tags: string[]
  onTagsChange: (tags: string[]) => void
  date?: string | null
  onDateChange?: (date: string | null) => void
  value: string
  onChange: (value: string) => void
  onCommand?: (request: CommandExecutionRequest) => Promise<boolean> | boolean
  executedCommandTexts?: Set<string>
  responses?: AiResponse[]
  relatedContent?: ReactNode
  // Notas do seletor `[[` (todos os cadernos); as do caderno atual vêm antes.
  notebookNotes?: Note[]
  notebooks?: Notebook[]
  currentNotebookId?: string | null
  onNavigateToNote?: (noteId: string) => void
  isCalendarNote?: boolean
  disableSlashCommands?: boolean
  // Sem o handle genérico de bloco (⋮⋮) nas linhas do editor.
  disableBlockHandles?: boolean
  // Sem a opção "Related" na régua (Reader: nota sem caderno fica fora do
  // Related content).
  disableRelatedTerms?: boolean
  previewMode?: boolean
  // "Ask AI" na toolbar de seleção (chat do caderno).
  onAskAi?: (text: string) => void
  // "List" do menu da marca e Ctrl+clique numa marca: abre a lista de marcas
  // nela (índice da marca na nota + rótulo).
  onShowMarkInList?: (index: number, label: string | null) => void
  // Rótulos de marca já usados (régua e menu da marca).
  markLabels?: string[]
  // Tags já usadas nas notas (autocomplete do "+ tag").
  tagSuggestions?: string[]
  // Clique numa tag da nota: lista das notas com a tag, de todos os cadernos.
  onOpenTag?: (tag: string) => void
  // Expõe a instância do Tiptap ao App (inserir resposta do chat na nota);
  // chamado com null quando o editor é destruído.
  onEditorReady?: (editor: TiptapEditor | null) => void
  // Tasks: status das tasks vinculadas (alimenta o checkbox dos itens com
  // task-ref), cadernos (projetos) para o "Add to Tasks" e callbacks de
  // criação/toggle.
  taskStatuses?: Map<string, TaskStatus>
  taskNotebooks?: Notebook[]
  suggestedTaskNotebookId?: string
  onCreateTasks?: (
    inputs: Array<{ title: string; checked: boolean }>,
    opts: { dueDate: string | null; project: ProjectChoice }
  ) => Promise<Task[]>
  // Conteúdo acima das tags: barra de propriedades da task (nota-corpo de
  // task), do tipo de nota ou o bloco "Due today" (nota diária do Calendar).
  topSlot?: ReactNode
  // Início da linha de data/tags: selo "Archived" e "+ type" da nota sem tipo.
  tagsRowSlot?: ReactNode
  // Botão "Archive" no fim da linha das tags (nota não arquivada).
  onArchive?: () => void
  onToggleLinkedTask?: (taskId: string, checked: boolean) => void
  // Pedido sobre uma marca da nota (lista de marcas, Ctrl+P, `==` do chat):
  // `reveal` rola até ela, põe o cursor nela, abre o menu e pisca; `resolve`
  // desfaz a marca (o texto fica). A marca é a de índice `index`, conferida
  // pelo texto. O App só passa o pedido quando a nota aberta é a dele;
  // consumido uma única vez.
  revealRequest?: { index: number; text: string; nonce: number; action: 'reveal' | 'resolve' } | null
  onRevealConsumed?: () => void
  // Id da nota: guarda o cursor e a rolagem dela e, ao montar de novo,
  // restaura os dois com o foco no editor (voltar à nota onde parou).
  viewStateKey?: string
  // false: restaura sem pôr o foco (nota lateral, que não toma o foco da
  // principal).
  restoreFocus?: boolean
}

function getMarkdown(editor: TiptapEditor): string {
  const storage = editor.storage as unknown as { markdown?: { getMarkdown(): string } }
  return storage.markdown?.getMarkdown() ?? editor.getText()
}

function findHeadingDomElements(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll('h1, h2, h3')) as HTMLElement[]
}

const NO_STRINGS: string[] = []
const TAG_SUGGESTIONS = 8

const HIDDEN_AUTOCOMPLETE: AutocompleteState = {
  visible: false,
  filter: '',
  suggestions: [],
  selectedIdx: 0,
  top: 0,
  left: 0,
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('failed to read file'))
    reader.readAsDataURL(file)
  })
}

function extractImageFile(items: ArrayLike<DataTransferItem> | null | undefined): File | null {
  if (!items) return null
  const arr = Array.from(items)
  for (const item of arr) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) return f
    }
  }
  return null
}

export function Editor({
  notebookName,
  subjectName,
  originName,
  title,
  onTitleChange,
  tags,
  onTagsChange,
  date,
  onDateChange,
  value,
  onChange,
  onCommand,
  executedCommandTexts,
  responses,
  relatedContent,
  notebookNotes = [],
  notebooks,
  currentNotebookId,
  onNavigateToNote,
  isCalendarNote = false,
  disableSlashCommands,
  disableBlockHandles = false,
  disableRelatedTerms = false,
  previewMode = false,
  onAskAi,
  onShowMarkInList,
  markLabels = NO_STRINGS,
  tagSuggestions = NO_STRINGS,
  onOpenTag,
  onEditorReady,
  taskStatuses,
  taskNotebooks = [],
  suggestedTaskNotebookId = '',
  onCreateTasks,
  onToggleLinkedTask,
  topSlot,
  tagsRowSlot,
  onArchive,
  revealRequest,
  onRevealConsumed,
  viewStateKey,
  restoreFocus = true,
}: EditorProps) {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  // Sugestão destacada no autocomplete do "+ tag" (-1 = nenhuma: Enter usa o
  // texto digitado).
  const [tagActive, setTagActive] = useState(-1)
  const [activeOffset, setActiveOffset] = useState<number | null>(null)
  const [autocomplete, setAutocomplete] = useState<AutocompleteState>(HIDDEN_AUTOCOMPLETE)
  const [searchVisible, setSearchVisible] = useState(false)
  const [notePickerAnchor, setNotePickerAnchor] = useState<PopoverAnchor | null>(null)
  const notePickerInsertPosRef = useRef<number>(0)
  // Aberto pelo `[[`: cancelar devolve o `[[` digitado.
  const notePickerFromBracketsRef = useRef(false)
  const [timePickerPos, setTimePickerPos] = useState<PopoverAnchor | null>(null)
  const timePickerInsertPosRef = useRef<number>(0)
  const [addTaskPos, setAddTaskPos] = useState<PopoverAnchor | null>(null)
  const addTaskItemsRef = useRef<EligibleTaskItem[]>([])
  const [insertMenuAnchor, setInsertMenuAnchor] = useState<PopoverAnchor | null>(null)
  const [linkPopover, setLinkPopover] = useState<LinkPopoverState | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // O BubbleMenu precisa do elemento de scroll (.body) como scrollTarget; o
  // ref é null no primeiro render, então o elemento também vai para o state.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null)
  const setScrollNode = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el
    setScrollEl(el)
  }, [])
  const titleRef = useRef<HTMLInputElement>(null)
  const dateInputRef = useRef<HTMLInputElement>(null)

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  // Último markdown que o pai conhece (o da nota ao montar, o emitido e o que
  // veio de fora). Nota que termina em bloco que não é parágrafo ganha um
  // parágrafo vazio na 1ª transação (TrailingNode): o `update` dispara sem o
  // markdown mudar, e gravar isso só mexeria na data de edição.
  const lastMdRef = useRef(value)
  const onCommandRef = useRef(onCommand)
  onCommandRef.current = onCommand
  const autocompleteRef = useRef(autocomplete)
  autocompleteRef.current = autocomplete
  const dismissedFingerprintRef = useRef<string | null>(null)
  const acceptSuggestionRef = useRef<(suggestion: string) => void>(() => {})

  const responsesRef = useRef<AiResponse[]>(responses ?? [])
  responsesRef.current = responses ?? []
  const onNavigateToNoteRef = useRef(onNavigateToNote)
  onNavigateToNoteRef.current = onNavigateToNote
  const isCalendarNoteRef = useRef(isCalendarNote)
  isCalendarNoteRef.current = isCalendarNote
  const disableSlashCommandsRef = useRef(disableSlashCommands)
  disableSlashCommandsRef.current = disableSlashCommands
  const previewModeRef = useRef(previewMode)
  previewModeRef.current = previewMode
  const onEditorReadyRef = useRef(onEditorReady)
  onEditorReadyRef.current = onEditorReady
  const onRevealConsumedRef = useRef(onRevealConsumed)
  onRevealConsumedRef.current = onRevealConsumed
  const onShowMarkInListRef = useRef(onShowMarkInList)
  onShowMarkInListRef.current = onShowMarkInList
  const imageViewer = useImageViewer()
  const openImage = imageViewer.open

  const contextValue = useMemo(
    () => ({ responses: responses ?? [] }),
    [responses]
  )

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      ...buildBaseExtensions('Capture your thoughts...', { linkOpenOnClick: false }),
      PreviewMode,
      SearchHighlight,
      ...(disableSlashCommands
        ? []
        : [
            CommandExtension.configure({
              getResponses: () => responsesRef.current,
            }),
          ]),
      // Marca do bloco sob o handle do gutter (arrasto/menu). Fora de
      // buildBaseExtensions de propósito: a janela Keep não tem gutter.
      ...(disableBlockHandles ? [] : [BlockHandle]),
    ],
    content: value,
    editorProps: {
      attributes: {
        class: styles.proseEditor,
        spellcheck: 'true',
      },
      handlePaste: (view, event) => {
        const file = extractImageFile(event.clipboardData?.items)
        if (!file) return false
        event.preventDefault()
        fileToDataUrl(file)
          .then((dataUrl) => {
            const imageType = view.state.schema.nodes['image']
            if (!imageType) return
            const node = imageType.create({ src: dataUrl })
            view.dispatch(view.state.tr.replaceSelectionWith(node))
          })
          .catch((err) => console.error('paste image failed', err))
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const file = extractImageFile(event.dataTransfer?.items)
        if (!file) return false
        event.preventDefault()
        const coords = { left: event.clientX, top: event.clientY }
        const pos = view.posAtCoords(coords)
        fileToDataUrl(file)
          .then((dataUrl) => {
            const imageType = view.state.schema.nodes['image']
            if (!imageType) return
            const node = imageType.create({ src: dataUrl })
            const insertPos = pos?.pos ?? view.state.selection.from
            view.dispatch(view.state.tr.insert(insertPos, node))
          })
          .catch((err) => console.error('drop image failed', err))
        return true
      },
      handleKeyDown: (view, event) => {
        const ac = autocompleteRef.current
        if (ac.visible && ac.suggestions.length > 0) {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setAutocomplete((prev) =>
              prev.visible
                ? { ...prev, selectedIdx: (prev.selectedIdx + 1) % prev.suggestions.length }
                : prev
            )
            return true
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            setAutocomplete((prev) =>
              prev.visible
                ? {
                    ...prev,
                    selectedIdx:
                      (prev.selectedIdx - 1 + prev.suggestions.length) %
                      prev.suggestions.length,
                  }
                : prev
            )
            return true
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            const info = getCurrentCommandLine(view.state, isCalendarNoteRef.current)
            dismissedFingerprintRef.current = info?.text ?? null
            setAutocomplete(HIDDEN_AUTOCOMPLETE)
            return true
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault()
            const selected = ac.suggestions[ac.selectedIdx]
            if (selected) {
              acceptSuggestionRef.current(selected)
            }
            return true
          }
        }

        // Ctrl+Shift+K: popover do link (editar o link do cursor ou criar um).
        // O Ctrl+K não chega aqui: é o atalho global da janela keep.
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.shiftKey && event.key.toLowerCase() === 'k') {
          event.preventDefault()
          const coords = view.coordsAtPos(view.state.selection.from)
          setLinkPopover({ mode: 'edit', anchor: anchorFromCoords(coords) })
          return true
        }

        // `[[` e `@` não abrem nada dentro de código (bloco, Mermaid ou
        // código inline): ali são texto.
        const { $from: $cursor, empty } = view.state.selection
        const inCode =
          !!$cursor.parent.type.spec.code || $cursor.marks().some((m) => m.type.spec.code)

        if (event.key === '[' && empty && !inCode) {
          const { from } = view.state.selection
          if (from > 0) {
            const textBefore = view.state.doc.textBetween(Math.max(0, from - 1), from)
            if (textBefore === '[') {
              event.preventDefault()
              const deleteTr = view.state.tr.delete(from - 1, from)
              view.dispatch(deleteTr)
              notePickerInsertPosRef.current = from - 1
              notePickerFromBracketsRef.current = true
              setNotePickerAnchor(anchorFromCoords(view.coordsAtPos(from - 1)))
              return true
            }
          }
        }

        // Gatilho "@" nas notas diárias do Calendar: abre o seletor de horário
        // para inserir um chip de lembrete. Só no começo de palavra (e-mail e
        // "a@b" digitam normal). Fora do Calendar, "@" digita normal.
        if (event.key === '@' && isCalendarNoteRef.current && empty && !inCode) {
          const charBefore = $cursor.parentOffset > 0
            ? view.state.doc.textBetween($cursor.pos - 1, $cursor.pos, '\n', '\n')
            : ''
          if (charBefore === '' || /[\s([{"'“‘]/.test(charBefore)) {
            event.preventDefault()
            const { from } = view.state.selection
            timePickerInsertPosRef.current = from
            setTimePickerPos(anchorFromCoords(view.coordsAtPos(from)))
            return true
          }
        }

        if (event.key === 'Enter' && !event.shiftKey) {
          if (disableSlashCommandsRef.current || previewModeRef.current) return false
          const info = getCurrentCommandLine(view.state, isCalendarNoteRef.current)
          if (!info) return false
          const { selection } = view.state
          const $from = selection.$from
          const atEnd = $from.parentOffset === $from.parent.content.size
          if (!atEnd) return false

          if (info.status === 'idle') return false

          // Comando local `/diagram`: bloco Mermaid vazio com o cursor dentro,
          // pronto para colar o código. O parágrafo depois dele é onde seguir
          // escrevendo com o desenho na tela.
          if (info.status === 'valid' && info.cmd === DIAGRAM_COMMAND.name) {
            const { codeBlock, paragraph } = view.state.schema.nodes
            if (!codeBlock) return false
            const tr = view.state.tr.replaceWith(info.paragraphPos, info.paragraphEnd, [
              codeBlock.create({ language: MERMAID_LANGUAGE }),
              paragraph.create(),
            ])
            tr.setSelection(TextSelection.create(tr.doc, info.paragraphPos + 1))
            view.dispatch(tr.scrollIntoView())
            return true
          }

          // Comando local `/tasks [filtro]`: a linha vira um bloco vivo de
          // tasks (só o filtro vai para o conteúdo) e a IA não é chamada.
          if (info.status === 'valid' && info.cmd === TASKS_COMMAND.name) {
            const { tasksQueryBlock, paragraph } = view.state.schema.nodes
            if (!tasksQueryBlock) return false
            const tr = view.state.tr.replaceWith(info.paragraphPos, info.paragraphEnd, [
              tasksQueryBlock.create({ filter: info.query || 'this week' }),
              paragraph.create(),
            ])
            // Cursor no parágrafo vazio logo após o bloco (atom = tamanho 1).
            tr.setSelection(TextSelection.create(tr.doc, info.paragraphPos + 2))
            view.dispatch(tr.scrollIntoView())
            return true
          }

          // Linha já executada: o Enter só abre linha nova, a menos que a
          // execução desta sessão tenha falhado (aí roda de novo).
          if (!canRunAgain(view.state, info.paragraphPos, responsesRef.current)) {
            return false
          }

          if (info.status === 'valid') {
            const commandId = nanoid()
            // A linha fica "em andamento" até o onCommand terminar e, depois,
            // segue o status da resposta (verde só no sucesso).
            view.dispatch(
              view.state.tr.setMeta(commandPluginKey, {
                type: 'setMark',
                pos: info.paragraphPos,
                text: info.text,
                status: 'executed',
                run: { commandId, pending: true },
              })
            )
            const settle = (ok: boolean) => {
              if (view.isDestroyed) return
              view.dispatch(view.state.tr.setMeta(commandPluginKey, { type: 'settleRun', commandId, ok }))
            }
            const fn = onCommandRef.current
            if (!fn) {
              settle(false)
            } else {
              try {
                const result = fn({
                  cmd: info.cmd,
                  query: info.query,
                  commandId,
                })
                if (result && typeof (result as Promise<boolean>).then === 'function') {
                  ;(result as Promise<boolean>).then(
                    (ok) => settle(ok !== false),
                    (err) => {
                      console.error('command execution failed', err)
                      settle(false)
                    }
                  )
                } else {
                  settle(result !== false)
                }
              } catch (err) {
                console.error('command execution failed', err)
                settle(false)
              }
            }
          } else if (info.status === 'invalid' || info.status === 'incomplete') {
            view.dispatch(
              view.state.tr.setMeta(commandPluginKey, {
                type: 'setMark',
                pos: info.paragraphPos,
                text: info.text,
                status: info.status,
              })
            )
          }
          return false
        }
        return false
      },
    },
    onUpdate: ({ editor }) => {
      const md = getMarkdown(editor)
      if (md === lastMdRef.current) return
      lastMdRef.current = md
      onChangeRef.current(md)
    },
  })

  // Sincroniza o estado de preview (ocultar slash commands) com o plugin.
  useEffect(() => {
    if (!editor) return
    setPreviewMode(editor as TiptapEditor, previewMode)
    // Ao ativar o preview, fecha o autocomplete de slash commands que
    // estivesse aberto — os comandos não funcionam nesse modo.
    if (previewMode && autocompleteRef.current.visible) {
      setAutocomplete(HIDDEN_AUTOCOMPLETE)
    }
  }, [editor, previewMode])

  acceptSuggestionRef.current = (suggestion: string) => {
    if (!editor) return
    const info = getCurrentCommandLine(editor.state, isCalendarNoteRef.current)
    if (!info) {
      setAutocomplete(HIDDEN_AUTOCOMPLETE)
      return
    }
    const from = info.paragraphPos + 1
    const to = info.paragraphEnd - 1
    // Comando que pede query entra com o espaço: é só digitar o termo.
    const text = findCommand(suggestion)?.takesQuery ? `${suggestion} ` : suggestion
    const tr = editor.state.tr.insertText(text, from, to)
    const newPos = from + text.length
    tr.setSelection(TextSelection.create(tr.doc, newPos))
    editor.view.dispatch(tr)
    editor.view.focus()
    dismissedFingerprintRef.current = suggestion
    setAutocomplete(HIDDEN_AUTOCOMPLETE)
  }

  const updateAutocomplete = useCallback(() => {
    if (!editor) return
    if (disableSlashCommands || previewMode) return
    // Sem foco no editor (montagem, cursor restaurado, texto vindo de fora)
    // não há o que sugerir; sem isto o popover abria sozinho por cima dos
    // modais e só o blur o fechava. O clique na linha roda isto de novo (a
    // transação de foco já vem com `isFocused`).
    if (!editor.isFocused) {
      if (autocompleteRef.current.visible) setAutocomplete(HIDDEN_AUTOCOMPLETE)
      return
    }
    const info = getCurrentCommandLine(editor.state, isCalendarNoteRef.current)
    if (!info) {
      dismissedFingerprintRef.current = null
      if (autocompleteRef.current.visible) {
        setAutocomplete(HIDDEN_AUTOCOMPLETE)
      }
      return
    }
    if (info.text.includes(' ')) {
      if (autocompleteRef.current.visible) {
        setAutocomplete(HIDDEN_AUTOCOMPLETE)
      }
      return
    }
    const suggestions = getCommandSuggestions(info.text, isCalendarNoteRef.current)
    if (suggestions.length === 0) {
      if (autocompleteRef.current.visible) {
        setAutocomplete(HIDDEN_AUTOCOMPLETE)
      }
      return
    }
    if (dismissedFingerprintRef.current === info.text) {
      return
    }
    dismissedFingerprintRef.current = null
    const coords = editor.view.coordsAtPos(editor.state.selection.from)
    setAutocomplete((prev) => {
      const sameSuggestions =
        prev.visible &&
        prev.suggestions.length === suggestions.length &&
        prev.suggestions.every((s, i) => s === suggestions[i])
      const selectedIdx = sameSuggestions
        ? Math.min(prev.selectedIdx, suggestions.length - 1)
        : 0
      const anchor = anchorFromCoords(coords)
      if (
        sameSuggestions &&
        prev.filter === info.text &&
        prev.selectedIdx === selectedIdx &&
        prev.top === anchor.top &&
        prev.left === anchor.left
      ) {
        return prev
      }
      return {
        visible: true,
        filter: info.text,
        suggestions,
        selectedIdx,
        ...anchor,
      }
    })
  }, [editor, disableSlashCommands, previewMode])

  useEffect(() => {
    if (!editor) return
    const handler = () => updateAutocomplete()
    const blurHandler = () => setAutocomplete(HIDDEN_AUTOCOMPLETE)
    editor.on('transaction', handler)
    editor.on('blur', blurHandler)
    updateAutocomplete()
    return () => {
      editor.off('transaction', handler)
      editor.off('blur', blurHandler)
    }
  }, [editor, updateAutocomplete])

  useEffect(() => {
    if (!editor) return
    const texts = executedCommandTexts ?? new Set<string>()
    editor.view.dispatch(
      editor.state.tr.setMeta(commandPluginKey, {
        type: 'syncExecuted',
        texts,
      })
    )
  }, [editor, executedCommandTexts])

  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(
      editor.state.tr.setMeta(commandPluginKey, { type: 'bumpResponses' })
    )
  }, [editor, responses])

  // Transação só de meta: não altera o doc, então não dispara onUpdate/autosave
  // (mesmo precedente do bumpResponses acima).
  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(
      editor.state.tr
        .setMeta(taskStatusPluginKey, taskStatuses ?? new Map())
        .setMeta('addToHistory', false)
    )
  }, [editor, taskStatuses])

  useEffect(() => {
    if (!editor) return
    const storage = editor.storage as unknown as { taskStatus: TaskStatusStorage }
    storage.taskStatus.onToggleLinked = onToggleLinkedTask ?? null
  }, [editor, onToggleLinkedTask])

  // Texto novo vindo de fora (ex.: a keep editou a nota do dia): fora do
  // desfazer (Ctrl+Z não volta ao texto anterior nem o grava de novo) e, com
  // o editor em uso, o cursor fica onde estava em vez de pular para o fim.
  useEffect(() => {
    if (!editor) return
    lastMdRef.current = value
    const current = getMarkdown(editor)
    if (current === value) return
    const head = editor.isFocused ? editor.state.selection.head : null
    editor.chain().setMeta('addToHistory', false).setContent(value, { emitUpdate: false }).run()
    if (head === null) return
    const { doc } = editor.state
    editor.view.dispatch(
      editor.state.tr
        .setSelection(Selection.near(doc.resolve(Math.min(head, doc.content.size))))
        .setMeta('addToHistory', false)
    )
  }, [value, editor])

  useEffect(() => {
    if (!editor) return
    onEditorReadyRef.current?.(editor as TiptapEditor)
    return () => onEditorReadyRef.current?.(null)
  }, [editor])

  useEffect(() => {
    if (!editor) return
    const detach = attachSpellCheckEnforcer(editor.view.dom)
    return detach
  }, [editor])

  // Cursor e rolagem da nota (`viewStateKey`): gravados a cada mudança e, ao
  // montar de novo, restaurados com o foco no editor. Com um pedido de marca
  // pendente na montagem, ele decide a posição (efeito abaixo) e nada é
  // restaurado.
  const skipViewRestoreRef = useRef(!!revealRequest)
  useEffect(() => {
    if (!editor || !viewStateKey) return
    const scrollEl = scrollRef.current
    const saved = getEditorViewState(viewStateKey)
    let frame = 0
    if (saved && !skipViewRestoreRef.current) {
      // `near`: a posição salva de um bloco selecionado (NodeSelection) cai
      // entre blocos, onde não cabe cursor de texto.
      const { doc, tr } = editor.state
      const pos = Math.min(saved.pos, doc.content.size)
      editor.view.dispatch(tr.setSelection(Selection.near(doc.resolve(pos))))
      const restoreScroll = () => {
        if (scrollEl) scrollEl.scrollTop = saved.scrollTop
      }
      restoreScroll()
      // No quadro seguinte: node views (React) e imagens ainda mudam a altura,
      // e o EditorContent ainda move o DOM do editor na montagem (o foco dado
      // antes se perderia). Não tira o foco de quem está digitando (título da
      // nota vazia, outro editor, chat).
      frame = requestAnimationFrame(() => {
        restoreScroll()
        const focused = document.activeElement
        const typing =
          focused instanceof HTMLInputElement ||
          focused instanceof HTMLTextAreaElement ||
          (focused instanceof HTMLElement && focused.isContentEditable)
        if (restoreFocus && !typing && !editor.isDestroyed) editor.view.focus()
      })
    }
    const save = () =>
      setEditorViewState(viewStateKey, {
        pos: editor.state.selection.head,
        scrollTop: scrollEl?.scrollTop ?? 0,
      })
    editor.on('selectionUpdate', save)
    scrollEl?.addEventListener('scroll', save, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      editor.off('selectionUpdate', save)
      scrollEl?.removeEventListener('scroll', save)
    }
  }, [editor, viewStateKey, restoreFocus])

  // Pedido sobre uma marca (R7). Acha o run pelo índice e confere o texto; se
  // não bater (nota editada desde a lista), o run de mesmo texto mais perto do
  // índice. Sem texto igual, `reveal` ainda vai ao índice; `resolve` não mexe
  // em nada (não desmarca a marca errada). Consumido sempre, inclusive sem
  // match: um pedido pendente nunca deve agir numa navegação futura.
  const revealNonceRef = useRef<number | null>(null)
  useEffect(() => {
    if (!editor || !revealRequest) return
    if (revealNonceRef.current === revealRequest.nonce) return
    revealNonceRef.current = revealRequest.nonce
    const { doc } = editor.state
    const runs = noteMarkRuns(doc)
    const key = (s: string) => normalizeName(s.replace(/\s+/g, ' ').trim())
    const wanted = key(revealRequest.text)
    const byIndex = runs[revealRequest.index]
    let run = byIndex && key(noteMarkRunText(doc, byIndex)) === wanted ? byIndex : undefined
    if (!run) {
      run = runs
        .map((r, i) => ({ r, d: Math.abs(i - revealRequest.index) }))
        .filter(({ r }) => key(noteMarkRunText(doc, r)) === wanted)
        .sort((a, b) => a.d - b.d)[0]?.r
    }
    if (!run && revealRequest.action === 'reveal') run = byIndex
    if (run) {
      const el = noteMarkElement(editor.view, run)
      el?.scrollIntoView({ block: 'center' })
      if (revealRequest.action === 'resolve') {
        removeNoteMarkRun(editor as TiptapEditor, run)
      } else {
        // Cursor no fim da marca e o menu dela aberto: rótulo, Ask AI e
        // "Remove mark" à mão.
        editor.chain().focus().setTextSelection(run.to).setMeta(NOTE_MARK_MENU_OPEN, true).run()
        if (el) {
          el.classList.remove('nm-flash')
          // Força reflow para reiniciar a animação em flashes repetidos.
          void el.offsetWidth
          el.classList.add('nm-flash')
          el.addEventListener('animationend', () => el.classList.remove('nm-flash'), { once: true })
        }
      }
    }
    onRevealConsumedRef.current?.()
  }, [editor, revealRequest])

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    // Ctrl/Cmd+clique numa marca: abre a lista de marcas nela. Tem que ser no
    // MOUSEDOWN, em captura: Ctrl+clique é o modificador de seleção de nó do
    // ProseMirror (`selectNodeModifier` → NodeSelection no bloco clicado) —
    // deixar o mousedown passar selecionaria o parágrafo. preventDefault corta
    // o caret nativo; stopPropagation corta o MouseDown do PM. Sem ctrl, nada
    // muda (o clique simples abre o menu da marca).
    const listHandler = (e: MouseEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      // Ctrl+clique num link da web: abre no navegador (o mesmo cuidado com o
      // modificador de seleção de nó do ProseMirror).
      const link = (e.target as Element).closest('a[href]')
      const linkHref = link?.getAttribute('href') ?? ''
      if (link && dom.contains(link) && /^https?:/i.test(linkHref)) {
        e.preventDefault()
        e.stopPropagation()
        openLink(linkHref)
        return
      }
      if (!onShowMarkInListRef.current) return
      const markEl = (e.target as Element).closest('mark[data-mark]')
      if (!markEl || !dom.contains(markEl)) return
      const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
      const run = pos ? noteMarkRunAt(editor.state, pos.pos) : null
      if (!run) return
      e.preventDefault()
      e.stopPropagation()
      onShowMarkInListRef.current(Math.max(noteMarkRunIndex(editor.state.doc, run), 0), run.label)
    }
    const handler = (e: MouseEvent) => {
      const anchor = (e.target as Element).closest('a')
      if (!anchor) return
      const href = anchor.getAttribute('href') ?? ''
      if (href.startsWith('monet://note/')) {
        e.preventDefault()
        e.stopPropagation()
        const noteId = href.slice('monet://note/'.length)
        if (noteId) onNavigateToNoteRef.current?.(noteId)
        return
      }
      // Clique simples num link da web: o cursor entra no link (o PM já pôs)
      // e a popover mostra o endereço com Open, Edit e Remove.
      if (/^https?:/i.test(href) && !(e.ctrlKey || e.metaKey) && editor.state.selection.empty) {
        const rect = anchor.getBoundingClientRect()
        setLinkPopover({ mode: 'view', anchor: { top: rect.bottom + 4, left: rect.left, lineTop: rect.top } })
      }
    }
    const detachImageOpener = attachNoteImageOpener(dom, openImage)
    dom.addEventListener('mousedown', listHandler, true)
    dom.addEventListener('click', handler, true)
    return () => {
      detachImageOpener()
      dom.removeEventListener('mousedown', listHandler, true)
      dom.removeEventListener('click', handler, true)
    }
  }, [editor, openImage])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'f') {
        // Dois editores convivem (modal da task sobre a nota, nota lateral da
        // aba Open): o Ctrl+F é do editor (ou do modal) que está com o foco;
        // sem foco em nenhum, a nota lateral não responde.
        if (!editor) return
        const owner = document.activeElement?.closest('[data-note-editor], [aria-modal="true"]')
        if (owner ? !owner.contains(editor.view.dom) : editor.view.dom.closest('[data-side-note]')) return
        e.preventDefault()
        setSearchVisible(v => !v)
      }
    }
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [editor])

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const handler = (e: MouseEvent) => {
      const selection = window.getSelection()
      const hasSelection = selection && selection.toString().length > 0
      if (hasSelection) {
        // Com texto selecionado fica o menu nativo (corretor ortográfico).
        setInsertMenuAnchor(null)
        return
      }
      e.preventDefault()
      // O que o menu insere entra no ponto do clique.
      const at = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (at) {
        const { doc } = editor.state
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(doc.resolve(at.pos))))
      }
      setInsertMenuAnchor({ top: e.clientY, left: e.clientX, lineTop: e.clientY })
    }
    dom.addEventListener('contextmenu', handler)
    return () => dom.removeEventListener('contextmenu', handler)
  }, [editor])

  // A popover do link no modo "ver" segue o cursor: sai do link ou o texto
  // muda, ela fecha.
  useEffect(() => {
    if (!editor || linkPopover?.mode !== 'view') return
    const onSelection = () => {
      if (!editor.isActive('link')) setLinkPopover(null)
    }
    const onUpdate = () => setLinkPopover(null)
    editor.on('selectionUpdate', onSelection)
    editor.on('update', onUpdate)
    return () => {
      editor.off('selectionUpdate', onSelection)
      editor.off('update', onUpdate)
    }
  }, [editor, linkPopover?.mode])

  function openLinkEditor() {
    if (!editor) return
    const coords = editor.view.coordsAtPos(editor.state.selection.from)
    setLinkPopover({ mode: 'edit', anchor: anchorFromCoords(coords) })
  }

  function closeLinkPopover(refocus: boolean) {
    setLinkPopover(null)
    if (refocus) editor?.commands.focus()
  }

  function openNotePickerAtCursor() {
    if (!editor) return
    const { from } = editor.state.selection
    notePickerInsertPosRef.current = from
    notePickerFromBracketsRef.current = false
    setNotePickerAnchor(anchorFromCoords(editor.view.coordsAtPos(from)))
    setInsertMenuAnchor(null)
  }

  function handleTimePickerConfirm(time: string) {
    setTimePickerPos(null)
    if (!editor) return
    const pos = timePickerInsertPosRef.current
    editor
      .chain()
      .focus()
      .insertContentAt(pos, [
        { type: 'reminderChip', attrs: { id: nanoid(), time } },
        { type: 'text', text: ' ' },
      ])
      .run()
  }

  function handleTimePickerCancel() {
    setTimePickerPos(null)
    if (!editor) return
    // Cancelou o seletor: recupera o "@" literal na posição do cursor.
    const pos = timePickerInsertPosRef.current
    editor.chain().focus().insertContentAt(pos, '@').run()
  }

  function handleAddToTasks() {
    if (!editor) return
    addTaskItemsRef.current = findEligibleTaskItems(editor.state)
    if (addTaskItemsRef.current.length === 0) return
    setAddTaskPos(anchorFromCoords(editor.view.coordsAtPos(editor.state.selection.to)))
  }

  function handleAddTaskCancel() {
    setAddTaskPos(null)
    editor?.commands.focus()
  }

  async function handleAddTaskConfirm(opts: { dueDate: string | null; project: ProjectChoice }) {
    setAddTaskPos(null)
    const items = addTaskItemsRef.current
    addTaskItemsRef.current = []
    if (!editor || !onCreateTasks || items.length === 0) return
    // O doc pode mudar durante a criação (edição, setContent vindo da keep):
    // acumula o mapping para levar as posições capturadas ao doc atual.
    const mapping = new Mapping()
    const onTransaction = ({ transaction }: { transaction: { mapping: Mapping } }) => {
      mapping.appendMapping(transaction.mapping)
    }
    editor.on('transaction', onTransaction)
    let created: Task[]
    try {
      created = await onCreateTasks(
        items.map((i) => ({ title: i.title, checked: i.checked })),
        opts
      )
    } finally {
      editor.off('transaction', onTransaction)
    }
    if (editor.isDestroyed) return
    // Insere a pill no fim do primeiro parágrafo de cada item, numa única
    // transação, do último item para o primeiro (posições anteriores não mudam).
    const { tr, schema } = editor.state
    const taskRefType = schema.nodes['taskRef']
    const order = items
      .map((item, i) => ({ mapped: mapping.mapResult(item.pos, 1), task: created[i] }))
      .sort((a, b) => b.mapped.pos - a.mapped.pos)
    for (const { mapped, task } of order) {
      const node = tr.doc.nodeAt(mapped.pos)
      if (!task || mapped.deleted || node?.type.name !== 'taskItem' || !node.firstChild) continue
      const para = node.firstChild
      const paraStart = mapped.pos + 1
      let paraEnd = paraStart + para.nodeSize
      // Pill de task que não existe mais: é substituída.
      let staleOffset = -1
      let staleSize = 0
      para.forEach((child, offset) => {
        if (staleOffset < 0 && child.type.name === 'taskRef') {
          staleOffset = offset
          staleSize = child.nodeSize
        }
      })
      if (staleOffset >= 0) {
        const stalePos = paraStart + 1 + staleOffset
        tr.delete(stalePos, stalePos + staleSize)
        paraEnd -= staleSize
      }
      const insertAt = paraEnd - 1
      const before = tr.doc.textBetween(Math.max(mapped.pos + 2, insertAt - 1), insertAt)
      const nodes = before === ' '
        ? [taskRefType.create({ id: task.id })]
        : [schema.text(' '), taskRefType.create({ id: task.id })]
      tr.insert(insertAt, nodes)
    }
    editor.view.dispatch(tr)
    editor.commands.focus()
  }

  function handleNotePickerSelect(note: Note) {
    setNotePickerAnchor(null)
    if (!editor) return
    const pos = notePickerInsertPosRef.current
    editor.chain().focus().insertContentAt(pos, {
      type: 'linkedNoteBlock',
      attrs: { noteId: note.id, collapsed: false },
    }).run()
  }

  // Cancelou o seletor: o `[[` digitado volta (do menu Insert, nada entra).
  function handleNotePickerCancel() {
    setNotePickerAnchor(null)
    if (!editor) return
    const chain = editor.chain().focus()
    if (notePickerFromBracketsRef.current) chain.insertContentAt(notePickerInsertPosRef.current, '[[')
    chain.run()
  }

  const headings: Heading[] = parseHeadings(value)

  const updateActiveHeading = useCallback(() => {
    const scrollEl = scrollRef.current
    if (!scrollEl || headings.length === 0) {
      setActiveOffset(null)
      return
    }
    const headingEls = findHeadingDomElements(scrollEl)
    if (headingEls.length === 0) {
      setActiveOffset(null)
      return
    }
    const scrollTop = scrollEl.getBoundingClientRect().top
    let visibleIndex = 0
    for (let i = 0; i < headingEls.length; i++) {
      const rect = headingEls[i].getBoundingClientRect()
      if (rect.top - scrollTop <= 8) {
        visibleIndex = i
      } else {
        break
      }
    }
    const matched = headings[visibleIndex] ?? findClosestHeading(headings, 0)
    setActiveOffset(matched?.offset ?? null)
  }, [headings])

  useEffect(() => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return
    updateActiveHeading()
    scrollEl.addEventListener('scroll', updateActiveHeading, { passive: true })
    return () => scrollEl.removeEventListener('scroll', updateActiveHeading)
  }, [updateActiveHeading])

  useEffect(() => {
    if (title === '' && value === '') {
      titleRef.current?.focus()
    }
  }, [])

  const handleNavigateToHeading = useCallback(
    (offset: number) => {
      const scrollEl = scrollRef.current
      if (!scrollEl) return
      const idx = headings.findIndex((h) => h.offset === offset)
      if (idx < 0) return
      const headingEls = findHeadingDomElements(scrollEl)
      const target = headingEls[idx]
      if (!target) return
      const scrollRect = scrollEl.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      scrollEl.scrollBy({ top: targetRect.top - scrollRect.top - 12, behavior: 'smooth' })
      setActiveOffset(offset)
    },
    [headings]
  )

  // Tags já usadas que casam com o digitado (sem caixa nem acento), fora as da
  // nota.
  const tagOptions = useMemo(() => {
    if (!adding) return NO_STRINGS
    const q = normalizeName(draft.trim().replace(/^#/, ''))
    const own = new Set(tags.map(normalizeName))
    return tagSuggestions
      .filter((t) => !own.has(normalizeName(t)) && normalizeName(t).includes(q))
      .slice(0, TAG_SUGGESTIONS)
  }, [adding, draft, tags, tagSuggestions])

  useEffect(() => setTagActive(-1), [draft])

  // Tag igual a uma já usada (sem caixa nem acento) entra com a grafia dela:
  // "pesquisa" não vira uma segunda tag ao lado de "Pesquisa". As tags que já
  // existem não mudam.
  function commitTag(value: string = draft) {
    const clean = value.trim().replace(/^#/, '')
    const key = normalizeName(clean)
    if (clean && !tags.some((t) => normalizeName(t) === key)) {
      onTagsChange([...tags, tagSuggestions.find((t) => normalizeName(t) === key) ?? clean])
    }
    setDraft('')
    setAdding(false)
  }

  function removeTag(tag: string) {
    onTagsChange(tags.filter((t) => t !== tag))
  }

  // Weekday é apenas exibição: o valor do input e o título persistido
  // permanecem DD/MM/YYYY.
  const calendarDate = isCalendarNote ? parseCalendarTitle(title) : null
  const weekdayLabel = calendarDate ? getWeekdayName(calendarDate) : null

  return (
    <div className={styles.editor} data-note-editor>
      {notebookName && (
        <span className={styles.notebookLabel}>
          {notebookName}{subjectName ? ` | ${subjectName}` : ''}{originName ? ` › ${originName}` : ''}
        </span>
      )}
      <div className={styles.titleRow}>
        <input
          ref={titleRef}
          data-note-title
          className={`${styles.title} ${weekdayLabel ? styles.titleCompact : ''}`}
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter e ↓ descem para o começo do corpo.
            if ((e.key === 'Enter' || e.key === 'ArrowDown') && !e.nativeEvent.isComposing && editor) {
              e.preventDefault()
              editor.chain().focus('start').run()
            }
          }}
          placeholder="Note title"
        />
        {weekdayLabel && <span className={styles.weekday}>— {weekdayLabel}</span>}
      </div>
      {topSlot}
      <div className={styles.tagsRow}>
        {tagsRowSlot}
        {onDateChange && (
          <span
            className={styles.dateWrapper}
            onClick={() => dateInputRef.current?.showPicker()}
            title="Date of the note: it shows on that day in the Calendar"
          >
            <CalendarBlank size={14} className={styles.dateIcon} aria-hidden />
            <input
              ref={dateInputRef}
              type="date"
              className={styles.dateInput}
              value={date ?? ''}
              onChange={(e) => onDateChange(e.target.value || null)}
              onClick={(e) => e.stopPropagation()}
              aria-label="Note date"
            />
            {date && (
              <button
                type="button"
                className={styles.dateClear}
                onClick={(e) => {
                  e.stopPropagation()
                  onDateChange(null)
                }}
                title="Clear the date"
                aria-label="Clear the date"
              >
                <X size={10} weight="bold" aria-hidden />
              </button>
            )}
          </span>
        )}
        <button
          className={styles.tagAdd}
          onClick={() => setAdding(true)}
          aria-label="Add tag"
          title="Add a tag"
          type="button"
        >
          <Tag size={14} aria-hidden />
          <span>tag</span>
        </button>
        {tags.map((t) => (
          <span key={t} className={styles.tag}>
            {onOpenTag ? (
              <button
                className={styles.tagOpen}
                onClick={() => onOpenTag(t)}
                title={`Notes tagged #${t}, from every notebook`}
                type="button"
              >
                #{t}
              </button>
            ) : (
              `#${t}`
            )}
            <button
              className={styles.tagRemove}
              onClick={() => removeTag(t)}
              aria-label={`remove tag ${t}`}
              title="Remove tag"
              type="button"
            >
              <X size={10} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        {adding && (
          <span className={styles.tagInputWrap}>
            <input
              className={styles.tagInput}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              // Sair do campo descarta o digitado: a tag só entra com Enter ou
              // com o clique numa sugestão.
              onBlur={() => {
                setDraft('')
                setAdding(false)
              }}
              onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
                if (e.key === 'ArrowDown' && tagOptions.length > 0) {
                  e.preventDefault()
                  setTagActive((i) => Math.min(i + 1, tagOptions.length - 1))
                } else if (e.key === 'ArrowUp' && tagOptions.length > 0) {
                  e.preventDefault()
                  setTagActive((i) => Math.max(i - 1, -1))
                } else if (e.key === 'Enter') {
                  commitTag(tagOptions[tagActive] ?? draft)
                } else if (e.key === 'Escape') {
                  setDraft('')
                  setAdding(false)
                }
              }}
              placeholder="New tag"
              role="combobox"
              aria-expanded={tagOptions.length > 0}
              aria-autocomplete="list"
            />
            {tagOptions.length > 0 && (
              <ul className={styles.tagSuggest} role="listbox">
                {tagOptions.map((t, i) => (
                  <li
                    key={t}
                    role="option"
                    aria-selected={i === tagActive}
                    className={i === tagActive ? styles.tagSuggestActive : undefined}
                    onMouseEnter={() => setTagActive(i)}
                    // Sem tirar o foco do input (o blur gravaria o digitado).
                    onMouseDown={(e) => {
                      e.preventDefault()
                      commitTag(t)
                    }}
                  >
                    #{t}
                  </li>
                ))}
              </ul>
            )}
          </span>
        )}
        {onArchive && (
          <button
            type="button"
            className={styles.archiveBtn}
            onClick={onArchive}
            title="Archive this note: it leaves the lists and stays in Archived"
          >
            <Archive size={14} aria-hidden />
            <span>Archive</span>
          </button>
        )}
      </div>
      <div className={styles.bodyWrap}>
        <div className={styles.body} ref={setScrollNode}>
          <SearchInNote
            editor={editor}
            visible={searchVisible}
            onClose={() => setSearchVisible(false)}
          />
          <EditorNotesProvider value={{ notes: notebookNotes, onNavigateToNote: onNavigateToNote ?? (() => {}) }}>
            <EditorResponsesProvider value={contextValue}>
              <EditorContent editor={editor} />
            </EditorResponsesProvider>
          </EditorNotesProvider>
          <BlockGutter
            editor={editor}
            scrollEl={scrollEl}
            disabled={previewMode}
            blockHandles={!disableBlockHandles}
          />
        </div>
        <HeadingNavigator
          content={value}
          activeOffset={activeOffset}
          onNavigate={handleNavigateToHeading}
        />
      </div>
      {timePickerPos && (
        <TimePicker
          position={timePickerPos}
          onConfirm={handleTimePickerConfirm}
          onCancel={handleTimePickerCancel}
        />
      )}
      {addTaskPos && (
        <AddTaskPopover
          position={addTaskPos}
          count={addTaskItemsRef.current.length}
          notebooks={taskNotebooks}
          suggestedNotebookId={suggestedTaskNotebookId}
          onConfirm={(opts) => void handleAddTaskConfirm(opts)}
          onCancel={handleAddTaskCancel}
        />
      )}
      {notePickerAnchor && (
        <NotePicker
          notes={notebookNotes}
          notebooks={notebooks}
          currentNotebookId={currentNotebookId}
          onSelect={handleNotePickerSelect}
          onClose={handleNotePickerCancel}
          anchor={notePickerAnchor}
        />
      )}
      {insertMenuAnchor && editor && (
        <InsertMenu
          editor={editor as TiptapEditor}
          anchor={insertMenuAnchor}
          onLinkNote={openNotePickerAtCursor}
          onClose={() => setInsertMenuAnchor(null)}
        />
      )}
      {linkPopover && editor && (
        <LinkPopover
          editor={editor as TiptapEditor}
          state={linkPopover}
          onEdit={() => setLinkPopover((prev) => (prev ? { ...prev, mode: 'edit' } : prev))}
          onClose={closeLinkPopover}
        />
      )}
      {relatedContent}
      {editor && <FormattingToolbar
          editor={editor as TiptapEditor}
          scrollEl={scrollEl}
          onAskAi={onAskAi}
          onAddToTasks={onCreateTasks ? handleAddToTasks : undefined}
          markLabels={markLabels}
          showRelated={!disableRelatedTerms}
          searchOpen={searchVisible}
          onEditLink={openLinkEditor}
        />}
      {editor && (
        <NoteMarkMenu
          editor={editor as TiptapEditor}
          scrollEl={scrollEl}
          labels={markLabels}
          onAskAi={onAskAi}
          onShowInList={onShowMarkInList}
        />
      )}
      <CommandAutocomplete
        state={autocomplete}
        onSelect={(s) => acceptSuggestionRef.current(s)}
        onHover={(idx) =>
          setAutocomplete((prev) => (prev.visible ? { ...prev, selectedIdx: idx } : prev))
        }
      />
      {imageViewer.viewer}
    </div>
  )
}
