import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowSquareOut,
  ArrowUp,
  BookmarkSimple,
  EyeSlash,
  ListBullets,
  Minus,
  Plus,
  SidebarSimple,
  Subtitles,
  TextAa,
  Translate,
  Waveform,
} from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Book, BookHighlight, Note, NoteType, Notebook, VideoBook, VocabularyItem } from '../../types'
import { storage } from '../../storage'
import { useBookQuotes } from '../../hooks/useBookQuotes'
import { useBookVocabulary } from '../../hooks/useBookVocabulary'
import { useLanguageSettings } from '../../hooks/useLanguageSettings'
import { useReaderTeacher } from '../../hooks/useReaderTeacher'
import { useRetell } from '../../hooks/useRetell'
import { useVocabularyMarks } from '../../hooks/useVocabularyMarks'
import { useVocabularyRemoval } from '../../hooks/useVocabularyRemoval'
import { useVocabularySend } from '../../hooks/useVocabularySend'
import { booksReadFile } from '../../lib/books'
import { ownsKeyboard } from '../../lib/keyboardTarget'
import { languageName, languageToolsOn } from '../../lib/language'
import { setNativeLanguage, setVocabHideSenses, setVocabMarks } from '../../lib/languageSettings'
import {
  buildJoinedNodeText,
  clearPageMarks,
  markEntryAtPoint,
  rangeFromNodeOffsets,
  setPageMarks,
  type MarkEntry,
} from '../../lib/pageMarks'
import { buildFeedbackMessage } from '../../lib/retell'
import { TRANSLATE_CHAR_LIMIT, classifySelection, type Translation } from '../../lib/translate'
import { translationFields, type VocabularyDraft } from '../../lib/vocabulary'
import { findTermOccurrences, videoSentenceAnchors } from '../../lib/vocabMatch'
import {
  DEFAULT_RATIO,
  LEFT_COLLAPSED_PX,
  LEFT_OPEN_PX,
  MIN_VIDEO_PX,
  fitColumns,
  videoPaneHeight,
} from '../../lib/videoLayout'
import { rangeForWords, readRange, readSelection, sentenceOfWord, type VideoSelection } from '../../lib/videoSelection'
import { followScroll, stepRate } from '../../lib/videoSync'
import {
  buildVideoTranscript,
  formatClock,
  outlineEntries,
  parseVideoFile,
  passageText,
  sourceLine,
  type VideoFile,
  type VideoTranscript,
} from '../../lib/videoTranscript'
import { LanguageBar } from '../LanguageTools/LanguageBar'
import { SavedWordPopover } from '../LanguageTools/SavedWordPopover'
import { SendVocabularyModal } from '../LanguageTools/SendVocabularyModal'
import { TranslatePopover } from '../LanguageTools/TranslatePopover'
import { VocabularyTab } from '../LanguageTools/VocabularyTab'
import { QuoteToNoteModal } from '../Reader/QuoteToNoteModal'
import { ReaderChatPanel } from '../Reader/ReaderChatPanel'
import { ReaderNotesPanel } from '../Reader/ReaderNotesPanel'
import { useReaderToast } from '../Reader/ReaderToast'
import { placeSelectionToolbar, type PlacementAnchor } from '../Reader/toolbarPlacement'
import type { SettingsSection } from '../Settings/SettingsModal'
import { StudyStrip, type StudyMenu } from './StudyStrip'
import { TranscriptSheet } from './TranscriptSheet'
import { VideoPane } from './VideoPane'
import { usePlaybackSeconds, useVideoPlayback, type VideoPlayback } from './useVideoPlayback'
import styles from './VideoReader.module.css'

export interface VideoReaderProps {
  // Este é o leitor de vídeo: o tipo impede que um livro chegue aqui por engano.
  book: VideoBook
  onBack: () => void
  onBookChange: (book: Book) => void
  // A língua do vídeo mudou (o "Change" do Translate): o Library atualiza o item.
  onBookLanguageChange: (language: string) => void
  // Chamado quando o arquivo da transcrição não pôde ser carregado.
  onLoadError?: () => void
  notebooks: Notebook[]
  notes: Note[]
  // Tipos de nota (vêm da janela principal): o escolhido no painel de notas
  // vale para a próxima nota criada.
  noteTypes: NoteType[]
  onCreateNotebook: (name: string) => Promise<Notebook>
  // `requestId` fica no 4º lugar (mesma assinatura do Chat) e o `typeId` no 5º.
  onCreateNote: (
    notebookId: string,
    title: string,
    content: string,
    requestId?: string,
    typeId?: string | null,
  ) => Promise<Note>
  onSaveNote: (note: Note) => Promise<void>
  // Abre o Settings do app (ModelSelector e faixa sem chave do chat).
  onOpenSettings: () => void
  // Tela de vídeo sem arquivo: tira o vídeo da Library (com confirmação).
  onRemoveBook?: () => void
  // Abre o Settings numa seção (o "Open Settings" do texto sem pontuação).
  onOpenSettingsSection: (section: SettingsSection) => void
  // O Mincer está gravando o som do sistema: o som do vídeo iria parar na gravação.
  mincerRecording: boolean
  // Cadernos com a IA desligada: a nota de perfil de língua de um deles não vale
  // para o professor de língua.
  disabledNotebookIds: ReadonlySet<string>
}

// Tamanho do texto: as faixas do EpubReader (duplicação deliberada — os leitores
// são independentes por decisão de arquitetura). Cabem no clamp do storage
// (0,5–3,0), então a coluna `zoom` é reaproveitada.
const MIN_FONT_SCALE = 0.8
const MAX_FONT_SCALE = 2
const FONT_SCALE_STEP = 0.1
const SAVE_DEBOUNCE_MS = 500

const SIDE_PANEL_COLLAPSED_KEY = 'monet:video-reader-sidepanel-collapsed'

// Coluna da direita (Chat e Notes): as chaves dos outros leitores. Os painéis
// são os mesmos, então a preferência é a mesma.
const SIDE_OPEN_KEY = 'monet:reader-chat-open'
const SIDE_TAB_KEY = 'monet:reader-side-tab'

// Proporção do vídeo na altura da coluna, quando o usuário arrastou a divisória.
const VIDEO_SPLIT_KEY = 'monet:video-split'
const DIVIDER_KEY_STEP_PX = 12

// Uma rolagem do próprio leitor leva este tempo, no máximo, para terminar: os
// eventos de rolagem dentro dele não são do usuário.
const PROGRAM_SCROLL_MS = 1000
// A frase que toca ficou acima da área quando o fim dela passa disto do topo.
const FOLLOW_EDGE_PX = 20
// Com a coluna do meio abaixo disto, a faixa de controles encolhe.
const NARROW_COLUMN_PX = 600
// O trecho que o chat vê é medido de novo este tempo depois da última rolagem.
const PASSAGE_WAIT_MS = 300

const NO_PUNCTUATION =
  'These captions have no punctuation, so the text is split at pauses and a line can stop in the middle of a sentence.'

// O que o chat do leitor diz da fonte e do texto que manda (ver readerContext.ts).
const CONTEXT_LABELS = { source: 'Video', text: 'Transcript on screen' }
// Um vídeo não tem grifos.
const NO_HIGHLIGHTS: BookHighlight[] = []

const TRANSLATE_PAUSED = 'Paused for the translation. Space resumes from the start of the sentence.'
// Um popover nunca sobe além da base da faixa de controles mais isto: o player e
// os controles ficam sempre à vista.
const POPOVER_GAP_PX = 8
// A frase de um item aberto da aba Vocabulary pisca por este tempo.
const FLASH_MS = 1200

type SideTab = 'chat' | 'notes'
type LeftTab = 'contents' | 'vocabulary'

// Um trecho da transcrição: o texto; a frase de contexto (a frase onde ele
// começa, ou o próprio texto quando ele passa de uma frase ou do limite do
// Translate); as frases que ele toca, para o Listen; as palavras do arquivo e o
// começo da primeira frase, para a âncora.
interface TranscriptSpot {
  text: string
  sentence: string
  first: number
  last: number
  from: number
  to: number
  t: number
}

// O popover de tradução aberto: de uma seleção (ou da frase que toca), de uma
// palavra marcada ("Translate here") ou de um item da aba Vocabulary.
type TranslateState =
  | { kind: 'spot' | 'here'; spot: TranscriptSpot; anchor: PlacementAnchor }
  | { kind: 'item'; item: VocabularyItem; anchor: PlacementAnchor }

// A palavra marcada que foi clicada ("onde você guardou").
interface SavedWordState {
  itemIds: string[]
  term: string
  spot: TranscriptSpot
  anchor: PlacementAnchor
}

function makeSpot(
  transcript: VideoTranscript,
  text: string,
  first: number,
  last: number,
  from: number,
  to: number,
): TranscriptSpot {
  const head = transcript.sentences[first]
  const sentence = first !== last || text.length > TRANSLATE_CHAR_LIMIT ? text : head.text
  return { text, sentence, first, last, from, to, t: head.start }
}

// O mesmo trecho nas frases refeitas, pelas palavras (`to` exclusivo).
function respot(transcript: VideoTranscript, spot: TranscriptSpot): TranscriptSpot | null {
  const first = sentenceOfWord(transcript.sentences, spot.from)
  const last = sentenceOfWord(transcript.sentences, spot.to - 1)
  if (first < 0 || last < 0) return null
  return makeSpot(transcript, spot.text, first, last, spot.from, spot.to)
}

function rectAnchor(rect: DOMRect): PlacementAnchor {
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
}

// A seleção na transcrição: o texto com as frases e as palavras dela, e onde a
// barra se ancora, nas coordenadas do conteúdo da área (rolam com o texto).
interface SelectionState {
  picked: VideoSelection
  anchor: PlacementAnchor
}

// Aceita qualquer valor vindo do banco sem quebrar a renderização.
function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  const clamped = Math.min(Math.max(MIN_FONT_SCALE, value), MAX_FONT_SCALE)
  // Arredonda para o passo: evita 0.7999999 vindo de somas de float e mantém
  // o rótulo em porcentagem inteira.
  return Math.round(clamped * 100) / 100
}

function fontSizeCss(scale: number): string {
  return `${Math.round(scale * 100)}%`
}

function readSplitRatio(): number {
  const stored = Number.parseFloat(localStorage.getItem(VIDEO_SPLIT_KEY) ?? '')
  return stored > 0 && stored < 1 ? stored : DEFAULT_RATIO
}

// As frases que cruzam a área da transcrição, da primeira à última. Sem nenhuma
// à vista (só o cabeçalho da folha, ou o fim dela), vale a mais próxima. `null`
// sem frases ou com a área sem altura.
function visibleSentences(area: HTMLElement): { first: number; last: number } | null {
  const spans = area.querySelectorAll('[data-s]')
  const { top, bottom } = area.getBoundingClientRect()
  if (spans.length === 0 || bottom <= top) return null
  // As frases estão em ordem na folha: a primeira que não acaba acima da área e,
  // dela em diante, a última que não começa abaixo.
  let low = 0
  let high = spans.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (spans[mid].getBoundingClientRect().bottom <= top) low = mid + 1
    else high = mid
  }
  const first = Math.min(low, spans.length - 1)
  high = spans.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (spans[mid].getBoundingClientRect().top < bottom) low = mid + 1
    else high = mid
  }
  return { first, last: Math.max(first, low - 1) }
}

interface FollowButtonProps {
  playback: VideoPlayback
  areaRef: RefObject<HTMLDivElement | null>
  onClick: () => void
}

// "Follow · 00:52", com a seta para o lado em que a frase que toca ficou. O
// tempo se atualiza sozinho, sem re-renderizar o leitor.
function FollowButton({ playback, areaRef, onClick }: FollowButtonProps) {
  const seconds = usePlaybackSeconds(playback)
  const { current } = playback
  const [above, setAbove] = useState(false)

  useEffect(() => {
    const area = areaRef.current
    const span = area?.querySelector(`[data-s="${current}"]`)
    if (!area || !span) return
    const update = () =>
      setAbove(span.getBoundingClientRect().bottom < area.getBoundingClientRect().top + FOLLOW_EDGE_PX)
    update()
    area.addEventListener('scroll', update, { passive: true })
    return () => area.removeEventListener('scroll', update)
  }, [areaRef, current])

  const Arrow = above ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      className={styles.followButton}
      onClick={onClick}
      title="Follow the video again (F)"
      data-video-follow
    >
      <Arrow size={13} aria-hidden />
      Follow · {formatClock(seconds)}
    </button>
  )
}

export function VideoReader({
  book,
  onBack,
  onBookChange,
  onBookLanguageChange,
  onLoadError,
  notebooks,
  notes,
  noteTypes,
  onCreateNotebook,
  onCreateNote,
  onSaveNote,
  onOpenSettings,
  onRemoveBook,
  onOpenSettingsSection,
  mincerRecording,
  disabledNotebookIds,
}: VideoReaderProps) {
  // `null` = arquivo da transcrição ainda carregando.
  const [file, setFile] = useState<VideoFile | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  // Inicializa a partir do item persistido: o componente é remontado pelo
  // Library a cada troca de item.
  const [fontScale, setFontScale] = useState(() => clampFontScale(book.zoom))
  const [sidePanelCollapsed, setSidePanelCollapsed] = useState(
    () => localStorage.getItem(SIDE_PANEL_COLLAPSED_KEY) !== '0',
  )
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem(SIDE_OPEN_KEY) === '1')
  const [sideTab, setSideTab] = useState<SideTab>(() =>
    localStorage.getItem(SIDE_TAB_KEY) === 'notes' ? 'notes' : 'chat',
  )
  const [splitRatio, setSplitRatio] = useState(readSplitRatio)
  const [columnSize, setColumnSize] = useState({ width: 0, height: 0 })
  // Acompanhar: a rolagem segue a frase que toca. Não é lembrado entre aberturas.
  const [follow, setFollow] = useState(true)
  // Menu aberto na faixa de controles.
  const [stripMenu, setStripMenu] = useState<StudyMenu | null>(null)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  // Trecho que o "Ask AI" da barra de seleção manda ao chat.
  const [pendingQuote, setPendingQuote] = useState<{
    text: string
    page: number
    positionLabel?: string
  } | null>(null)
  // As frases que estão na tela: o trecho que o chat vê.
  const [passage, setPassage] = useState<{ first: number; last: number } | null>(null)
  const [leftTab, setLeftTab] = useState<LeftTab>('contents')
  const [translate, setTranslate] = useState<TranslateState | null>(null)
  const [savedWord, setSavedWord] = useState<SavedWordState | null>(null)
  // Hide text: a transcrição borrada, para ouvir antes de ler. Não é lembrado.
  const [textHidden, setTextHidden] = useState(false)
  // O Translate pausou o vídeo: a linha de mensagem diz como retomar.
  const [pausedForTranslate, setPausedForTranslate] = useState(false)
  // O topo útil dos popovers (coordenadas da janela): a base da faixa de controles.
  const [popoverTop, setPopoverTop] = useState<number | undefined>(undefined)
  // O reconto que o "Ask for feedback" manda ao chat.
  const [pendingSend, setPendingSend] = useState<{ text: string } | null>(null)

  const bodyRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const selectionBarRef = useRef<HTMLDivElement>(null)
  const translatePopoverRef = useRef<HTMLDivElement>(null)
  const savedWordRef = useRef<HTMLDivElement>(null)
  // As marcas das palavras guardadas na transcrição: o clique acha a palavra.
  const markEntriesRef = useRef<MarkEntry[]>([])
  const saveFontTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingFontRef = useRef<number | null>(null)
  const passageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const programScrollUntilRef = useRef(0)
  // A primeira ida à frase (a do ponto salvo, ao abrir) é sem animação.
  const followedOnceRef = useRef(false)
  // Das duas colunas do lado, a que foi aberta por último: é a que fica quando
  // o meio aperta.
  const lastOpenedRef = useRef<'left' | 'right'>('right')

  const bookRef = useRef(book)
  bookRef.current = book
  const onBookChangeRef = useRef(onBookChange)
  onBookChangeRef.current = onBookChange
  const onLoadErrorRef = useRef(onLoadError)
  onLoadErrorRef.current = onLoadError

  const { toast, showToast } = useReaderToast()

  // Abre a coluna da direita numa aba.
  const openSide = useCallback((tab: SideTab) => {
    lastOpenedRef.current = 'right'
    setSideTab(tab)
    setSideOpen(true)
  }, [])
  const showNotesTab = useCallback(() => openSide('notes'), [openSide])
  const {
    addQuoteToNote,
    addToNoteTitle,
    openNote,
    showNote,
    viewRequest,
    linkVersion,
    modal: quoteModal,
  } = useBookQuotes({
    bookId: book.id,
    bookTitle: book.title,
    notes,
    notebooks,
    onSaveNote,
    showToast,
    onShowNotes: showNotesTab,
  })

  // Ferramentas de língua: só em vídeo de outra língua, ou como o Settings ›
  // Language mandar. Com elas, o chat ganha o professor de língua, a barra de
  // seleção ganha Translate, Listen e Add to vocabulary, e a coluna da esquerda
  // ganha a aba Vocabulary.
  const languageSettings = useLanguageSettings()
  const toolsOn = languageToolsOn(book.language, languageSettings.nativeLanguage, languageSettings.toolsMode)
  const vocabulary = useBookVocabulary(book, toolsOn)
  const vocabSend = useVocabularySend({
    book,
    items: vocabulary.items,
    notes,
    notebooks,
    noteTypes,
    onCreateNotebook,
    onCreateNote,
    onSaveNote,
    showToast,
    showNote,
    markSent: vocabulary.markSent,
  })
  const retell = useRetell({
    book,
    format: 'video',
    items: vocabulary.items,
    selectedIds: vocabSend.selectedIds,
    notes,
    notebooks,
    noteTypes,
    onCreateNotebook,
    onCreateNote,
    onSaveNote,
    showToast,
    openNote,
  })
  // Marca no texto: as palavras e frases guardadas neste vídeo e nos outros livros
  // da mesma língua.
  const marksEnabled = toolsOn && languageSettings.vocabMarks
  const marks = useVocabularyMarks({ book, enabled: marksEnabled, bookItems: vocabulary.items })
  const removeVocabularyItems = useVocabularyRemoval({ vocabulary, showToast })

  // Toda gravação do item passa por aqui. A referência é atualizada na hora: duas
  // mudanças seguidas (a posição e o tamanho do texto, ao sair) partem uma da
  // outra, e nenhuma desfaz a anterior.
  const updateBook = useCallback((patch: Partial<VideoBook>, failure: string) => {
    const updated: VideoBook = { ...bookRef.current, ...patch }
    bookRef.current = updated
    onBookChangeRef.current(updated)
    void storage.saveBook(updated).catch((err) => console.error(failure, err))
  }, [])

  // ─── Carga da transcrição (uma vez por vídeo) + last_opened_at ──────────
  useEffect(() => {
    let cancelled = false

    updateBook({ lastOpenedAt: Date.now() }, 'failed to save last_opened_at')

    void booksReadFile(bookRef.current.filePath)
      .then((bytes) => {
        if (!cancelled) setFile(parseVideoFile(bytes))
      })
      .catch(() => {
        if (cancelled) return
        setLoadFailed(true)
        onLoadErrorRef.current?.()
      })

    return () => {
      cancelled = true
    }
  }, [updateBook])

  const flushPendingFont = useCallback(() => {
    const scale = pendingFontRef.current
    if (scale == null) return
    pendingFontRef.current = null
    updateBook({ zoom: scale }, 'failed to save video text size')
  }, [updateBook])

  // Flush do debounce no unmount, como nos outros leitores.
  useEffect(() => {
    return () => {
      if (saveFontTimerRef.current) clearTimeout(saveFontTimerRef.current)
      flushPendingFont()
    }
  }, [flushPendingFont])

  useEffect(() => {
    try {
      localStorage.setItem(SIDE_PANEL_COLLAPSED_KEY, sidePanelCollapsed ? '1' : '0')
    } catch (err) {
      console.error('failed to persist video reader side panel toggle', err)
    }
  }, [sidePanelCollapsed])

  useEffect(() => {
    try {
      localStorage.setItem(SIDE_OPEN_KEY, sideOpen ? '1' : '0')
    } catch (err) {
      console.error('failed to persist video reader side toggle', err)
    }
  }, [sideOpen])

  useEffect(() => {
    try {
      localStorage.setItem(SIDE_TAB_KEY, sideTab)
    } catch (err) {
      console.error('failed to persist video reader side tab', err)
    }
  }, [sideTab])

  // As frases dependem da língua: são refeitas quando o usuário a corrige.
  const language = book.language ?? file?.language ?? ''
  const transcript = useMemo(() => (file ? buildVideoTranscript(file, language) : null), [file, language])
  const outline = useMemo(() => (file && transcript ? outlineEntries(file, transcript) : []), [file, transcript])

  // Frases refeitas (a língua mudou, pelo "Change" do Translate): os índices de
  // frase guardados eram das de antes. A seleção e a palavra marcada saem (o texto
  // foi redesenhado); o Translate segue aberto, com o trecho nas frases novas pelas
  // palavras, que não mudam de índice.
  const shownTranscriptRef = useRef(transcript)
  useEffect(() => {
    const before = shownTranscriptRef.current
    shownTranscriptRef.current = transcript
    if (!before || !transcript || before === transcript) return
    setSelection(null)
    document.getSelection()?.removeAllRanges()
    setSavedWord(null)
    setTranslate((open) => {
      if (!open || open.kind === 'item') return open
      const spot = respot(transcript, open.spot)
      return spot ? { ...open, spot } : null
    })
  }, [transcript])

  // O professor de língua do chat vê as palavras guardadas no trecho que está na
  // tela (as de frase com começo dentro dele).
  const pageItems = useMemo(() => {
    const first = passage ? transcript?.sentences[passage.first] : undefined
    const last = passage ? transcript?.sentences[passage.last] : undefined
    if (!first || !last) return []
    return vocabulary.items.filter(
      (item) => item.anchor.format === 'video' && item.anchor.t >= first.start && item.anchor.t <= last.end,
    )
  }, [vocabulary.items, passage, transcript])
  const { teacher, turnOn: turnTeacherOn } = useReaderTeacher({
    book,
    toolsOn,
    nativeLanguage: languageSettings.nativeLanguage,
    notes,
    disabledNotebookIds,
    pageItems,
  })

  const savePosition = useCallback(
    (seconds: number) =>
      updateBook(
        { resumeSec: seconds, lastPage: Math.max(1, Math.round(seconds)) },
        'failed to save video position',
      ),
    [updateBook],
  )

  const playback = useVideoPlayback({
    book,
    file,
    transcript,
    frameRef,
    areaRef,
    mincerRecording,
    onPosition: savePosition,
  })
  const { current, seekToSentence } = playback
  // Sem player, o lugar do vídeo é uma faixa, sem controles nem divisória.
  const hasPlayer = playback.status !== 'offline' && playback.status !== 'blocked' && playback.status !== 'unavailable'

  // Frase anterior, frase seguinte e repetir são gestos de "ir a esta frase",
  // como o clique nela: o texto volta a acompanhar o vídeo.
  function stepSentence(direction: 1 | -1) {
    playback.stepSentence(direction)
    setFollow(true)
  }

  function replaySentence() {
    playback.replay()
    setFollow(true)
  }

  // Tira a barra de seleção e desfaz a seleção do texto.
  function clearSelection() {
    setSelection(null)
    document.getSelection()?.removeAllRanges()
  }

  // ─── Teclado ─────────────────────────────────────────────────────────────
  // Os atalhos do leitor num lugar só. Quem tem o foco num campo de texto ou
  // num modal fica com a tecla, e Ctrl, Alt e Meta são dos atalhos do app. O
  // listener é registrado uma vez; a ref, trocada a cada render, mantém o
  // handler atual.
  const handleKeyRef = useRef<(event: globalThis.KeyboardEvent) => void>(() => {})
  handleKeyRef.current = (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || ownsKeyboard(event.target)) return
    // Com um modal aberto o vídeo fica parado, esteja o foco onde estiver. Na
    // tela de arquivo ausente não há o que controlar.
    if (loadFailed || document.querySelector('[aria-modal="true"]')) return
    const { key } = event

    if (key === 'Escape') {
      // Primeiro o popover aberto, depois o menu, por fim a seleção (e a barra dela).
      if (translate) setTranslate(null)
      else if (savedWord) setSavedWord(null)
      else if (stripMenu) setStripMenu(null)
      else clearSelection()
      return
    }
    if (key === ' ' && hasPlayer) {
      // Com o foco num botão, o Espaço também o acionaria: o preventDefault o impede.
      event.preventDefault()
      if (!event.repeat) playback.toggle()
      return
    }
    // Num anúncio a transcrição espera o vídeo: só o Espaço e o Esc valem.
    if (playback.ad) return
    if (key === 'f' || key === 'F') {
      setFollow(true)
      return
    }
    if ((key === 's' || key === 'S') && textHidden) {
      if (!event.repeat) revealCurrent()
      return
    }
    // Translate e Add to vocabulary não dependem do player.
    if (toolsOn && (key === 't' || key === 'T')) {
      event.preventDefault()
      if (!event.repeat) handleTranslate()
      return
    }
    if (toolsOn && (key === 'v' || key === 'V') && selection) {
      event.preventDefault()
      if (!event.repeat) handleAddToVocabulary()
      return
    }
    // As demais teclas são as dos controles da faixa, e valem quando eles valem.
    if (!hasPlayer || playback.status === 'loading') return

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault()
      stepSentence(key === 'ArrowLeft' ? -1 : 1)
      return
    }
    // Tecla segurada: só as setas repetem.
    if (event.repeat) return
    if (key === 'r' || key === 'R') {
      if (event.shiftKey) playback.toggleLoop()
      else replaySentence()
    } else if (key === 'p' || key === 'P') {
      playback.togglePauseAtEnd()
    } else if (toolsOn && (key === 'l' || key === 'L')) {
      // Sem seleção, a frase atual uma vez.
      if (selection) handleListen()
      else if (current >= 0) playback.playRange(current, current)
    } else if (key === '<' || key === '>') {
      const rate = stepRate(playback.rate, key === '<' ? -1 : 1)
      if (rate !== playback.rate) playback.setRate(rate)
    }
  }

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => handleKeyRef.current(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A faixa some com o player (vídeo indisponível): o menu dela não fica aberto
  // à espera da volta.
  useEffect(() => {
    if (!hasPlayer) setStripMenu(null)
  }, [hasPlayer])

  // ─── Altura do vídeo e divisória ─────────────────────────────────────────
  useLayoutEffect(() => {
    const column = columnRef.current
    if (!column) return
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = column
      setColumnSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(column)
    return () => observer.disconnect()
  }, [])

  const frameHeight = videoPaneHeight({
    columnHeight: columnSize.height,
    columnWidth: columnSize.width,
    ratio: splitRatio,
  })

  // A proporção que dá a altura pedida, já dentro dos limites da coluna.
  function ratioForHeight(px: number): number {
    if (columnSize.height <= 0) return splitRatio
    const height = videoPaneHeight({
      columnHeight: columnSize.height,
      columnWidth: columnSize.width,
      ratio: px / columnSize.height,
    })
    return height / columnSize.height
  }

  function persistSplit(ratio: number) {
    try {
      localStorage.setItem(VIDEO_SPLIT_KEY, String(ratio))
    } catch (err) {
      console.error('failed to persist the video size', err)
    }
  }

  function handleDividerPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    // Sem isto o arrasto começa uma seleção de texto. A captura mantém o
    // arrasto com a divisória mesmo com o ponteiro sobre o player.
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startY: event.clientY, startHeight: frameHeight }
  }

  function handleDividerPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (drag) setSplitRatio(ratioForHeight(drag.startHeight + event.clientY - drag.startY))
  }

  function handleDividerPointerEnd() {
    if (!dragRef.current) return
    dragRef.current = null
    persistSplit(splitRatio)
  }

  function handleDividerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? DIVIDER_KEY_STEP_PX : -DIVIDER_KEY_STEP_PX
    const ratio = ratioForHeight(frameHeight + step)
    setSplitRatio(ratio)
    persistSplit(ratio)
  }

  function resetSplit() {
    try {
      localStorage.removeItem(VIDEO_SPLIT_KEY)
    } catch (err) {
      console.error('failed to reset the video size', err)
    }
    setSplitRatio(DEFAULT_RATIO)
  }

  // ─── Colunas do lado ─────────────────────────────────────────────────────
  function expandSidePanel() {
    lastOpenedRef.current = 'left'
    setSidePanelCollapsed(false)
  }

  // Chat e Notes: clicar na aba que já está aberta fecha a coluna; clicar na
  // outra troca de aba.
  function selectSideTab(tab: SideTab) {
    if (sideOpen && sideTab === tab) setSideOpen(false)
    else openSide(tab)
  }

  // A coluna do meio nunca fica estreita demais para o vídeo: com as duas do
  // lado abertas e sem espaço, a aberta por último fica e a outra cede. Vale ao
  // abrir uma coluna, quando a janela encolhe e quando a da direita é alargada.
  // Medido depois de montado e antes da pintura.
  useLayoutEffect(() => {
    const body = bodyRef.current
    const column = columnRef.current
    if (!body || !column) return
    const width = body.clientWidth
    const leftWidth = sidePanelCollapsed ? LEFT_COLLAPSED_PX : LEFT_OPEN_PX
    const closes = fitColumns({
      width,
      leftOpen: !sidePanelCollapsed,
      rightOpen: sideOpen,
      rightWidth: Math.max(0, width - leftWidth - column.clientWidth),
      lastOpened: lastOpenedRef.current,
    })
    if (closes === 'left') {
      setSidePanelCollapsed(true)
    } else if (closes === 'right') {
      setSideOpen(false)
      showToast({ message: `${sideTab === 'notes' ? 'Notes' : 'Chat'} closed to keep room for the video` })
    }
  }, [sidePanelCollapsed, sideOpen, sideTab, columnSize.width, showToast])

  // ─── Acompanhar o vídeo ──────────────────────────────────────────────────
  // Traz a frase de volta à vista; dentro da faixa central, a rolagem não anda.
  const revealSentence = useCallback((index: number, behavior: ScrollBehavior = 'smooth') => {
    const area = areaRef.current
    const span = area?.querySelector(`[data-s="${index}"]`)
    if (!area || !span) return
    const areaTop = area.getBoundingClientRect().top
    const rect = span.getBoundingClientRect()
    const delta = followScroll({
      areaHeight: area.clientHeight,
      sentenceTop: rect.top - areaTop,
      sentenceBottom: rect.bottom - areaTop,
    })
    if (!delta) return
    programScrollUntilRef.current = performance.now() + PROGRAM_SCROLL_MS
    area.scrollTo({ top: area.scrollTop + delta, behavior })
  }, [])

  // A cada troca de frase, e quando o texto muda de lugar por outro motivo (o
  // tamanho da letra, a largura da coluna).
  useEffect(() => {
    if (!follow || current < 0) return
    revealSentence(current, followedOnceRef.current ? 'smooth' : 'auto')
    followedOnceRef.current = true
  }, [follow, current, fontScale, columnSize.width, revealSentence])

  // ─── Trecho que o chat vê ────────────────────────────────────────────────
  // As frases que estão na tela, medidas um pouco depois de a rolagem parar.
  const schedulePassage = useCallback(() => {
    if (passageTimerRef.current) clearTimeout(passageTimerRef.current)
    passageTimerRef.current = setTimeout(() => {
      passageTimerRef.current = null
      const next = areaRef.current ? visibleSentences(areaRef.current) : null
      setPassage((prev) => (prev?.first === next?.first && prev?.last === next?.last ? prev : next))
    }, PASSAGE_WAIT_MS)
  }, [])

  // O texto também muda de lugar sem rolagem: ao carregar, com o tamanho da
  // letra e com o tamanho da área.
  useEffect(() => {
    schedulePassage()
  }, [transcript, fontScale, columnSize, frameHeight, hasPlayer, schedulePassage])

  useEffect(() => {
    return () => {
      if (passageTimerRef.current) clearTimeout(passageTimerRef.current)
    }
  }, [])

  // Rolar por conta própria desliga o acompanhar; a rolagem do próprio leitor não.
  function handleAreaScroll() {
    if (performance.now() > programScrollUntilRef.current) setFollow(false)
    schedulePassage()
  }

  // Roda, barra de rolagem ou tecla: a rolagem que vier agora é do usuário.
  function markUserScroll() {
    programScrollUntilRef.current = 0
  }

  // Selecionar texto na folha também desliga; sem seleção, a barra dela some.
  useEffect(() => {
    const onSelectionChange = () => {
      const selected = document.getSelection()
      if (!selected || selected.isCollapsed || !selected.anchorNode) {
        setSelection(null)
        return
      }
      if (areaRef.current?.contains(selected.anchorNode)) setFollow(false)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [])

  // ─── Seleção e barra ─────────────────────────────────────────────────────
  // Ao soltar o mouse com texto da transcrição selecionado, a barra aparece. A
  // leitura espera o clique acabar: um clique dentro de uma seleção só a desfaz
  // depois do mouseup.
  function handleAreaMouseUp() {
    window.setTimeout(() => {
      const area = areaRef.current
      // Com Hide text não há seleção nem barra.
      if (!area || !file || !transcript || textHidden) return
      const picked = readSelection(area, transcript, file.words)
      if (!picked) {
        setSelection(null)
        return
      }
      const areaRect = area.getBoundingClientRect()
      setSelection({
        picked,
        anchor: {
          x: picked.rect.left - areaRect.left + area.scrollLeft,
          y: picked.rect.top - areaRect.top + area.scrollTop,
          w: picked.rect.width,
          h: picked.rect.height,
        },
      })
    }, 0)
  }

  // Um clique fora da barra a fecha (o clique nela não desfaz a seleção). O
  // popover de tradução da seleção fecha do mesmo jeito; o clique dentro dele não
  // fecha nada.
  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (selectionBarRef.current?.contains(target) || translatePopoverRef.current?.contains(target)) return
      setSelection(null)
      setTranslate((prev) => (prev?.kind === 'spot' ? null : prev))
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  // A barra fica acima da seleção, ou abaixo quando não cabe, sempre dentro da
  // parte visível da área da transcrição: nunca sobre o vídeo nem sobre a faixa
  // de controles. Medida depois de montada e antes da pintura.
  useLayoutEffect(() => {
    const bar = selectionBarRef.current
    const area = areaRef.current
    if (!selection || !bar || !area) return
    const { left, top } = placeSelectionToolbar(
      selection.anchor,
      { width: bar.offsetWidth, height: bar.offsetHeight },
      { left: 0, top: area.scrollTop, right: area.clientWidth, bottom: area.scrollTop + area.clientHeight },
    )
    bar.style.left = `${left}px`
    bar.style.top = `${top}px`
  }, [selection])

  // ─── Marcas das palavras guardadas ───────────────────────────────────────
  // O pontilhado: as ocorrências das formas guardadas (deste vídeo e dos outros
  // livros da mesma língua), por palavra inteira, só no texto das frases; e as
  // frases guardadas neste vídeo, no lugar de origem. As palavras vêm antes das
  // frases (o clique vale a primeira que contém o ponto). Com Hide text, nada.
  useEffect(() => {
    const area = areaRef.current
    if (!area || !file || !transcript || !marksEnabled || textHidden) {
      markEntriesRef.current = []
      clearPageMarks('vocab')
      return
    }
    const inSentence = (node: Node) => node.parentElement?.closest('[data-s]') != null
    const entries: MarkEntry[] = []
    const { text, nodes } = buildJoinedNodeText(area)
    for (const occurrence of findTermOccurrences(text, marks.terms)) {
      const range = rangeFromNodeOffsets(document, nodes, occurrence.start, occurrence.end)
      // O cabeçalho da folha e os títulos de capítulo não são fala do vídeo.
      if (range && inSentence(range.startContainer) && inSentence(range.endContainer)) {
        entries.push({ range, itemIds: occurrence.itemIds })
      }
    }
    for (const anchor of videoSentenceAnchors(marks.items, book.id)) {
      const range = rangeForWords(area, transcript, file.words, anchor.from, anchor.to)
      if (range) entries.push({ range, itemIds: [anchor.itemId] })
    }
    markEntriesRef.current = entries
    if (entries.length > 0) setPageMarks('vocab', entries.map((entry) => entry.range))
    else clearPageMarks('vocab')
  }, [marksEnabled, marks.terms, marks.items, file, transcript, textHidden, book.id])
  useEffect(() => () => clearPageMarks('vocab'), [])

  // Os itens que a marca clicada mostra, na lista viva (remover um tira da lista).
  const savedWordItems = useMemo(() => {
    if (!savedWord) return []
    const wanted = new Set(savedWord.itemIds)
    return marks.items.filter((item) => wanted.has(item.id))
  }, [savedWord, marks.items])
  useEffect(() => {
    if (savedWord && savedWordItems.length === 0) setSavedWord(null)
  }, [savedWord, savedWordItems.length])
  useEffect(() => {
    if (!marksEnabled || textHidden) setSavedWord(null)
  }, [marksEnabled, textHidden])

  // Desligar o Hide text limpa os revelados.
  useEffect(() => {
    if (textHidden) return
    areaRef.current?.querySelectorAll('[data-revealed]').forEach((span) => span.removeAttribute('data-revealed'))
  }, [textHidden])

  // O aviso da pausa da tradução vale até o vídeo voltar a tocar.
  useEffect(() => {
    if (playback.status === 'playing') setPausedForTranslate(false)
  }, [playback.status])

  // Com um popover aberto, o topo útil é a base da faixa de controles (sem
  // player, o topo da área da transcrição), medida depois de cada render: a linha
  // de mensagem da faixa pode ter acabado de aparecer.
  const popoverOpen = translate !== null || savedWord !== null
  useLayoutEffect(() => {
    if (!popoverOpen) return
    const strip = columnRef.current?.querySelector('[data-video-strip]')
    const top = strip
      ? strip.getBoundingClientRect().bottom + POPOVER_GAP_PX
      : areaRef.current?.getBoundingClientRect().top
    setPopoverTop((prev) => (prev === top ? prev : top))
  })

  // A citação da seleção: o texto, com o tempo do começo da primeira frase (em
  // segundos inteiros, é a "página" do registro da citação).
  function selectedQuote(): { text: string; page: number; positionLabel: string } | null {
    const start = selection ? transcript?.sentences[selection.picked.first]?.start : undefined
    if (!selection || start === undefined) return null
    return { text: selection.picked.text, page: Math.max(1, Math.round(start)), positionLabel: formatClock(start) }
  }

  async function handleCopyText() {
    if (!selection) return
    const { text } = selection.picked
    clearSelection()
    try {
      await navigator.clipboard.writeText(text)
    } catch (err) {
      console.error('clipboard write failed', err)
    }
  }

  function handleAddToNote() {
    const quote = selectedQuote()
    if (!quote) return
    clearSelection()
    addQuoteToNote(quote.text, quote.page, quote.positionLabel)
  }

  // "Ask AI": abre o chat e põe o trecho no campo como citação; o usuário
  // completa e envia.
  function askAiAbout(text: string, page: number, positionLabel: string) {
    setPendingQuote({ text, page, positionLabel })
    openSide('chat')
  }

  function handleAskAi() {
    const quote = selectedQuote()
    if (!quote) return
    clearSelection()
    askAiAbout(quote.text, quote.page, quote.positionLabel)
  }

  // "Ask for feedback" da aba Notes: o reconto vai ao chat com o professor ligado,
  // e o chat o envia.
  function askFeedback(retelling: string) {
    turnTeacherOn()
    setPendingSend({ text: buildFeedbackMessage(retelling) })
    openSide('chat')
  }

  // ─── Ferramentas de língua ───────────────────────────────────────────────
  function selectionSpot(): TranscriptSpot | null {
    if (!selection || !transcript) return null
    const { text, first, last, from, to } = selection.picked
    return makeSpot(transcript, text, first, last, from, to)
  }

  function sentenceSpot(index: number): TranscriptSpot | null {
    const sentence = transcript?.sentences[index]
    if (!sentence || !transcript) return null
    return makeSpot(transcript, sentence.text, index, index, sentence.from, sentence.to)
  }

  // O retângulo do trecho agora, na janela: a área pode ter rolado desde a seleção.
  function spotAnchor(spot: TranscriptSpot): PlacementAnchor | null {
    const area = areaRef.current
    const range = area && transcript && file ? rangeForWords(area, transcript, file.words, spot.from, spot.to) : null
    return range ? rectAnchor(range.getBoundingClientRect()) : null
  }

  // As frases de um item guardado neste vídeo, pelas palavras da âncora.
  function itemSentences(item: VocabularyItem): [number, number] | null {
    if (!transcript || item.anchor.format !== 'video') return null
    const first = sentenceOfWord(transcript.sentences, item.anchor.from)
    const last = sentenceOfWord(transcript.sentences, item.anchor.to - 1)
    return first < 0 || last < 0 ? null : [first, last]
  }

  // Abrir o Translate pausa o vídeo; o Espaço seguinte recomeça a frase.
  function pauseForTranslate() {
    if (playback.status === 'playing' || playback.status === 'buffering') setPausedForTranslate(true)
    playback.pause('translate')
  }

  // A seleção, ou sem ela a frase que toca. A seleção continua marcada.
  function handleTranslate() {
    if (translate) return
    const spot = selection ? selectionSpot() : sentenceSpot(current)
    const anchor = spot ? spotAnchor(spot) : null
    if (!spot || !anchor) return
    setTranslate({ kind: 'spot', spot, anchor })
    pauseForTranslate()
    setFollow(false)
  }

  // Listen toca o trecho no próprio player: das frases que a seleção toca, do
  // começo da primeira ao fim da última, e para.
  function handleListen() {
    if (!selection) return
    const { first, last } = selection.picked
    clearSelection()
    playback.playRange(first, last)
  }

  function vocabularyDraft(spot: TranscriptSpot, translation: Translation | null): VocabularyDraft {
    return {
      text: spot.text,
      sentence: spot.sentence,
      kind: classifySelection(spot.text, spot.sentence),
      ...translationFields(translation),
      page: Math.max(1, Math.round(spot.t)),
      positionLabel: formatClock(spot.t),
      anchor: { format: 'video', t: spot.t, from: spot.from, to: spot.to },
    }
  }

  async function saveToVocabulary(draft: VocabularyDraft) {
    try {
      const result = await vocabulary.add(draft)
      showToast({
        message: result === 'added' ? `Added to vocabulary · ${draft.positionLabel}` : 'Already in your vocabulary',
      })
    } catch (err) {
      console.error('failed to save the vocabulary item', err)
      showToast({ message: "Couldn't save to vocabulary. Try again.", tone: 'error' })
    }
  }

  // "Add to vocabulary" da barra (e a tecla V): o item entra sem tradução, sem
  // chamar a IA.
  function handleAddToVocabulary() {
    const spot = selectionSpot()
    if (!spot) return
    clearSelection()
    void saveToVocabulary(vocabularyDraft(spot, null))
  }

  function changeBookLanguage(code: string) {
    void storage.setBookLanguage(book.id, code).catch((err) => console.error('failed to save video language', err))
    onBookLanguageChange(code)
  }

  // O sentido do popover vira o do item (que estava sem tradução).
  function saveItemTranslation(item: VocabularyItem, translation: Translation | null) {
    const saved = vocabulary.items.find((i) => i.id === item.id)
    setTranslate(null)
    if (!saved || !translation) return
    const { sense, baseForm } = translationFields(translation)
    vocabulary
      .update({ ...saved, sense, baseForm: baseForm ?? saved.baseForm })
      .then(() => showToast({ message: 'Translation saved' }))
      .catch((err) => {
        console.error('failed to save the translation', err)
        showToast({ message: "Couldn't save the translation. Try again.", tone: 'error' })
      })
  }

  // A frase de um item da aba pisca, por DOM direto (a folha não re-renderiza).
  function flashSentence(index: number) {
    const span = areaRef.current?.querySelector<HTMLElement>(`[data-s="${index}"]`)
    if (!span) return
    span.classList.remove(styles.sentenceFlash)
    void span.offsetWidth
    span.classList.add(styles.sentenceFlash)
    window.setTimeout(() => span.classList.remove(styles.sentenceFlash), FLASH_MS)
  }

  // Item da aba: o vídeo vai à frase sem tocar, o texto rola até ela e ela pisca.
  function openVocabularyItem(item: VocabularyItem) {
    const sentences = itemSentences(item)
    if (!sentences) {
      showToast({ message: "This item's place in the video wasn't found.", tone: 'error' })
      return
    }
    seekToSentence(sentences[0], { play: false })
    revealSentence(sentences[0])
    flashSentence(sentences[0])
  }

  function listenToItem(item: VocabularyItem) {
    const sentences = itemSentences(item)
    if (sentences) playback.playRange(sentences[0], sentences[1])
  }

  // "Listen to list": a frase de cada item, em sequência, no próprio player.
  function handleListenToList() {
    const ranges = vocabSend.listenItems
      .map(itemSentences)
      .filter((range): range is [number, number] => range !== null)
    playback.playQueue(ranges)
  }

  // ─── Palavra marcada no texto ────────────────────────────────────────────
  function openSavedWord(entry: MarkEntry) {
    const area = areaRef.current
    if (!area || !file || !transcript) return
    const read = readRange(area, transcript, file.words, entry.range)
    const term = entry.range.toString().replace(/\s+/g, ' ').trim()
    if (!read || !term) return
    clearSelection()
    setSavedWord({
      itemIds: entry.itemIds,
      term,
      spot: makeSpot(transcript, read.text, read.first, read.last, read.from, read.to),
      anchor: rectAnchor(entry.range.getBoundingClientRect()),
    })
  }

  // O clique simples numa palavra marcada abre o "onde você guardou" e não leva o
  // vídeo à frase (a folha nem fica sabendo do clique).
  function handleAreaClickCapture(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.detail !== 1 || markEntriesRef.current.length === 0) return
    if (document.getSelection()?.toString().trim()) return
    const entry = markEntryAtPoint(markEntriesRef.current, event.clientX, event.clientY)
    if (!entry) return
    event.stopPropagation()
    openSavedWord(entry)
  }

  // Remove só o que foi guardado neste vídeo; o que veio de outro livro fica.
  function handleSavedWordRemove() {
    const own = savedWordItems.filter((item) => item.bookId === book.id)
    setSavedWord(null)
    void removeVocabularyItems(own)
  }

  // ─── Hide text ───────────────────────────────────────────────────────────
  function toggleTextHidden() {
    clearSelection()
    setTextHidden((hidden) => !hidden)
  }

  // Mostra a frase que toca (Reveal e a tecla S), por DOM direto.
  function revealCurrent() {
    if (!textHidden || current < 0) return
    areaRef.current?.querySelector(`[data-s="${current}"]`)?.setAttribute('data-revealed', '')
  }

  // Clique numa frase: o vídeo vai a ela e toca, e o texto volta a acompanhar.
  const handleSentenceClick = useCallback(
    (sentence: number) => {
      seekToSentence(sentence, { play: true })
      setFollow(true)
    },
    [seekToSentence],
  )

  // O tempo do parágrafo faz o mesmo com a primeira frase dele.
  const handleParagraphTime = useCallback(
    (paragraph: number) => {
      const first = transcript?.paragraphs[paragraph]?.first
      if (first !== undefined) handleSentenceClick(first)
    },
    [transcript, handleSentenceClick],
  )

  // Entrada do Contents: leva o vídeo à frase, sem tocar, e mostra o texto.
  function goToOutlineEntry(sentence: number) {
    seekToSentence(sentence, { play: false })
    revealSentence(sentence)
  }

  function changeFontScale(next: number) {
    const scale = clampFontScale(next)
    if (scale === fontScale) return
    setFontScale(scale)

    if (saveFontTimerRef.current) clearTimeout(saveFontTimerRef.current)
    pendingFontRef.current = scale
    saveFontTimerRef.current = setTimeout(() => {
      saveFontTimerRef.current = null
      flushPendingFont()
    }, SAVE_DEBOUNCE_MS)
  }

  // Abre no YouTube, no tempo em que o vídeo está aqui.
  function openOnYoutube() {
    const seconds = Math.floor(playback.positionNow())
    const at = seconds > 0 ? `&t=${seconds}s` : ''
    void openUrl(`https://www.youtube.com/watch?v=${encodeURIComponent(book.videoId)}${at}`).catch((err) =>
      console.warn('failed to open the video on YouTube', err),
    )
  }

  if (loadFailed) {
    return (
      <div className={styles.reader}>
        <div className={styles.errorState}>
          <p className={styles.errorMessage}>This video's transcript file is missing.</p>
          <div className={styles.errorActions}>
            <button type="button" className={styles.primary} onClick={onBack}>
              Back to Library
            </button>
            {onRemoveBook && (
              <button type="button" className={styles.secondary} onClick={onRemoveBook}>
                Remove from Library
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const SourceIcon = file?.source.kind === 'audio' ? Waveform : Subtitles
  const meta = file
    ? [book.author, formatClock(file.durationSec, false), language && languageName(language)].filter(Boolean)
    : []

  // O que o chat vê: o trecho da transcrição que está na tela (o texto é
  // estendido para trás, ver `passageText`). Antes da primeira medida, só a
  // posição do vídeo.
  const shown = passage && transcript?.sentences[passage.last] ? passage : null
  const passageClock =
    shown && transcript
      ? `${formatClock(transcript.sentences[shown.first].start)}–${formatClock(transcript.sentences[shown.last].end)}`
      : formatClock(playback.positionNow())
  const getPassageText = async () =>
    shown && transcript ? passageText(transcript, shown.first, shown.last) : null
  const activeLeftTab: LeftTab = toolsOn ? leftTab : 'contents'
  const chatOpen = sideOpen && sideTab === 'chat'
  const notesOpen = sideOpen && sideTab === 'notes'

  return (
    <div className={styles.reader}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toolbarButton} onClick={onBack}>
          <ArrowLeft size={13} aria-hidden />
          Library
        </button>

        <div className={styles.titleGroup}>
          <span className={styles.formatBadge}>video</span>
          <span className={styles.title} title={book.title}>
            {book.title}
          </span>
        </div>

        <div className={styles.fontControls} role="group" aria-label="Text size" title="Text size">
          <TextAa size={16} className={styles.controlIcon} aria-hidden />
          <button
            type="button"
            className={styles.navButton}
            onClick={() => changeFontScale(fontScale - FONT_SCALE_STEP)}
            disabled={fontScale <= MIN_FONT_SCALE}
            aria-label="Decrease text size"
            title="Smaller text"
          >
            <Minus size={12} aria-hidden />
          </button>
          <span className={styles.fontLabel}>{fontSizeCss(fontScale)}</span>
          <button
            type="button"
            className={styles.navButton}
            onClick={() => changeFontScale(fontScale + FONT_SCALE_STEP)}
            disabled={fontScale >= MAX_FONT_SCALE}
            aria-label="Increase text size"
            title="Larger text"
          >
            <Plus size={12} aria-hidden />
          </button>
        </div>

        <button
          type="button"
          className={`${styles.toolbarButton} ${textHidden ? styles.toolbarButtonActive : ''}`}
          onClick={toggleTextHidden}
          aria-pressed={textHidden}
          title="Listen first: blur the transcript and reveal one sentence at a time (S)"
          data-video-hide-text
        >
          <EyeSlash size={14} aria-hidden />
          Hide text
        </button>

        <button
          type="button"
          className={styles.toolbarButton}
          onClick={openOnYoutube}
          title="Open the video on YouTube at the current time (your browser)"
        >
          <ArrowSquareOut size={14} aria-hidden />
          Open on YouTube
        </button>

        <div className={styles.sideTabGroup}>
          <button
            type="button"
            className={`${styles.toolbarButton} ${chatOpen ? styles.toolbarButtonActive : ''}`}
            onClick={() => selectSideTab('chat')}
            aria-pressed={chatOpen}
            aria-label="Toggle chat panel"
            data-video-side="chat"
          >
            Chat
          </button>
          <button
            type="button"
            className={`${styles.toolbarButton} ${notesOpen ? styles.toolbarButtonActive : ''}`}
            onClick={() => selectSideTab('notes')}
            aria-pressed={notesOpen}
            aria-label="Toggle notes panel"
            data-video-side="notes"
          >
            Notes
          </button>
        </div>
      </div>

      <div className={styles.readerBody} ref={bodyRef} data-video-body>
        <aside
          className={`${styles.sidePanel} ${sidePanelCollapsed ? styles.sidePanelCollapsed : ''}`}
          style={{ width: sidePanelCollapsed ? LEFT_COLLAPSED_PX : LEFT_OPEN_PX }}
          aria-label="Video navigation"
          data-video-left={sidePanelCollapsed ? 'collapsed' : 'open'}
        >
          {sidePanelCollapsed ? (
            <div className={styles.sidePanelRail}>
              <button
                type="button"
                className={styles.sidePanelRailToggle}
                onClick={expandSidePanel}
                aria-label="Expand panel"
                title="Expand"
              >
                <SidebarSimple size={16} aria-hidden />
              </button>
              <button
                type="button"
                className={styles.sidePanelRailButton}
                onClick={() => {
                  setLeftTab('contents')
                  expandSidePanel()
                }}
                aria-label="Show contents"
                title="Contents"
              >
                <ListBullets size={16} aria-hidden />
              </button>
              {toolsOn && (
                <button
                  type="button"
                  className={styles.sidePanelRailButton}
                  onClick={() => {
                    setLeftTab('vocabulary')
                    expandSidePanel()
                  }}
                  aria-label="Show vocabulary"
                  title="Vocabulary"
                >
                  <BookmarkSimple size={16} aria-hidden />
                </button>
              )}
            </div>
          ) : (
            <>
              <div className={styles.sidePanelTabs}>
                <button
                  type="button"
                  className={styles.sidePanelCollapseBtn}
                  onClick={() => setSidePanelCollapsed(true)}
                  aria-label="Collapse panel"
                  title="Collapse"
                >
                  <SidebarSimple size={16} aria-hidden />
                </button>
                {toolsOn ? (
                  <>
                    <button
                      type="button"
                      className={`${styles.sidePanelTab} ${activeLeftTab === 'contents' ? styles.sidePanelTabActive : ''}`}
                      onClick={() => setLeftTab('contents')}
                      data-video-left-tab="contents"
                    >
                      Contents
                    </button>
                    <button
                      type="button"
                      className={`${styles.sidePanelTab} ${activeLeftTab === 'vocabulary' ? styles.sidePanelTabActive : ''}`}
                      onClick={() => setLeftTab('vocabulary')}
                      data-video-left-tab="vocabulary"
                    >
                      Vocabulary
                    </button>
                  </>
                ) : (
                  <span className={`${styles.sidePanelTab} ${styles.sidePanelTabActive}`}>Contents</span>
                )}
              </div>
              {activeLeftTab === 'vocabulary' ? (
                <VocabularyTab
                  items={vocabulary.items}
                  hideSenses={languageSettings.vocabHideSenses}
                  onToggleHideSenses={() => setVocabHideSenses(!languageSettings.vocabHideSenses)}
                  marksOn={languageSettings.vocabMarks}
                  onToggleMarks={() => setVocabMarks(!languageSettings.vocabMarks)}
                  selectedIds={vocabSend.selectedIds}
                  onToggleSelected={vocabSend.toggleSelected}
                  onOpenItem={openVocabularyItem}
                  onListenItem={listenToItem}
                  onTranslateItem={(item, anchor) => {
                    setTranslate({ kind: 'item', item, anchor })
                    pauseForTranslate()
                  }}
                  onRemoveItem={(item) => void removeVocabularyItems([item])}
                  onOpenSent={vocabSend.openSent}
                  sendLabel={vocabSend.sendLabel}
                  canSend={vocabSend.canSend}
                  onSend={vocabSend.send}
                  destinationLabel={vocabSend.destinationLabel}
                  onChangeDestination={vocabSend.openChange}
                  onListenToList={handleListenToList}
                  canRetell={retell.canRetell}
                  onRetell={retell.retell}
                  sourceNoun="video"
                />
              ) : (
              <div className={styles.outline}>
                {outline.map((entry) => (
                  <button
                    key={entry.start}
                    type="button"
                    className={styles.outlineItem}
                    title={entry.label}
                    onClick={() => goToOutlineEntry(entry.sentence)}
                  >
                    <span className={styles.outlineTime}>{formatClock(entry.start)}</span>
                    <span className={styles.outlineLabel}>{entry.label}</span>
                  </button>
                ))}
              </div>
              )}
            </>
          )}
        </aside>

        <div className={styles.videoColumn} ref={columnRef}>
          <VideoPane
            status={playback.status}
            errorCode={playback.errorCode}
            frameRef={frameRef}
            frameHeight={frameHeight}
            onRetry={playback.retry}
            onOpenOnYoutube={openOnYoutube}
          />
          {hasPlayer && (
            <>
              <StudyStrip
                playback={playback}
                durationSec={book.totalPages}
                file={file}
                narrow={columnSize.width > 0 && columnSize.width < NARROW_COLUMN_PX}
                menu={stripMenu}
                onMenuChange={setStripMenu}
                onStepSentence={stepSentence}
                onReplay={replaySentence}
                onOpenOnYoutube={openOnYoutube}
                onResetSize={resetSplit}
                notice={pausedForTranslate ? TRANSLATE_PAUSED : null}
                textHidden={textHidden}
                onReveal={revealCurrent}
                languageKeys={toolsOn}
              />
              <div
                className={styles.divider}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize the video"
                aria-valuenow={frameHeight}
                aria-valuemin={MIN_VIDEO_PX}
                tabIndex={0}
                title="Drag to resize the video · Double-click to reset"
                onPointerDown={handleDividerPointerDown}
                onPointerMove={handleDividerPointerMove}
                onPointerUp={handleDividerPointerEnd}
                onPointerCancel={handleDividerPointerEnd}
                onKeyDown={handleDividerKeyDown}
                onDoubleClick={resetSplit}
                data-video-divider
              >
                <span className={styles.dividerGrip} />
              </div>
            </>
          )}

          <div className={styles.transcriptWrap}>
            <div
              className={`${styles.transcriptArea} ${textHidden ? styles.transcriptHidden : ''}`}
              ref={areaRef}
              tabIndex={-1}
              onClickCapture={handleAreaClickCapture}
              onScroll={handleAreaScroll}
              onWheel={markUserScroll}
              onPointerDown={markUserScroll}
              onKeyDown={markUserScroll}
              onMouseUp={handleAreaMouseUp}
              data-video-transcript
              data-follow={follow ? 'on' : 'off'}
              data-current-sentence={current}
              data-passage={shown ? `${shown.first}-${shown.last}` : undefined}
              data-text-hidden={textHidden ? 'on' : 'off'}
            >
              {file && transcript ? (
                <div className={styles.sheet}>
                  <header className={styles.sheetHeader}>
                    <h1 className={styles.sheetTitle}>{book.title}</h1>
                    <p className={styles.sheetMeta}>{meta.join(' · ')}</p>
                    <p className={styles.sheetSource}>
                      <SourceIcon size={13} aria-hidden />
                      {sourceLine(file.source)}
                    </p>
                    {file.dubbed && (
                      <p className={styles.sheetSource}>
                        <Translate size={13} aria-hidden />
                        This video has more than one audio track. If the sound is in another language, choose the
                        original track in the player's settings.
                      </p>
                    )}
                    {file.source.punctuation === 'none' && (
                      <div className={styles.sheetBanner}>
                        <span className={styles.sheetBannerText}>
                          {NO_PUNCTUATION} Add your OpenRouter key in Settings to get punctuation the next time
                          you add a video.
                        </span>
                        <button
                          type="button"
                          className={styles.sheetBannerAction}
                          onClick={() => onOpenSettingsSection('openrouter')}
                        >
                          Open Settings
                        </button>
                      </div>
                    )}
                    {file.source.punctuation === 'failed' && (
                      <div className={styles.sheetBanner}>
                        <span className={styles.sheetBannerText}>
                          {NO_PUNCTUATION} The punctuation added by AI was discarded
                          {file.source.punctuationNote ? `: ${file.source.punctuationNote}` : '.'}
                        </span>
                      </div>
                    )}
                  </header>
                  <TranscriptSheet
                    transcript={transcript}
                    fontScale={fontScale}
                    onParagraphTime={handleParagraphTime}
                    onSentenceClick={handleSentenceClick}
                  />
                </div>
              ) : (
                <p className={styles.loadingText}>Loading…</p>
              )}
              {selection && !translate && !textHidden && (
                <div
                  ref={selectionBarRef}
                  className={`${styles.selectionBar} ${toolsOn ? styles.selectionBarStacked : ''}`}
                  role="toolbar"
                  aria-label="Selection"
                  // O clique na barra não desfaz a seleção do texto, e o mouseup
                  // dela não é o fim de uma seleção nova.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseUp={(event) => event.stopPropagation()}
                  data-video-selection-bar
                >
                  {toolsOn && (
                    <LanguageBar
                      onTranslate={handleTranslate}
                      onListen={handleListen}
                      onAddToVocabulary={handleAddToVocabulary}
                    />
                  )}
                  <div className={toolsOn ? styles.selectionBarRow : styles.selectionBarContents}>
                  <button
                    type="button"
                    className={styles.selectionBarButton}
                    onClick={() => void handleCopyText()}
                    data-video-selection="copy"
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    className={styles.selectionBarButton}
                    onClick={handleAddToNote}
                    title={addToNoteTitle}
                    data-video-selection="note"
                  >
                    Add to note
                  </button>
                  <button
                    type="button"
                    className={styles.selectionBarButton}
                    onClick={handleAskAi}
                    data-video-selection="ask"
                  >
                    Ask AI
                  </button>
                  </div>
                </div>
              )}
            </div>
            {!follow && current >= 0 && (
              <FollowButton playback={playback} areaRef={areaRef} onClick={() => setFollow(true)} />
            )}
          </div>
        </div>

        {/* SEMPRE montados, como nos outros leitores: fechar a coluna só os
            esconde. Desmontar o ReaderChatPanel cancelaria uma resposta em
            andamento, e desmontar o ReaderNotesPanel perderia o caderno e a nota
            escolhidos. */}
        <ReaderChatPanel
          book={book}
          pageNum={Math.max(1, Math.round(playback.positionNow()))}
          totalPages={book.totalPages}
          highlights={NO_HIGHLIGHTS}
          getPageText={getPassageText}
          positionLabel={`${passageClock} of ${formatClock(book.totalPages)}`}
          contextChipLabel={passageClock}
          open={chatOpen}
          onClose={() => setSideOpen(false)}
          pendingQuote={pendingQuote}
          onPendingQuoteConsumed={() => setPendingQuote(null)}
          notebooks={notebooks}
          notes={notes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          onOpenNote={openNote}
          showToast={showToast}
          onOpenSettings={onOpenSettings}
          teacher={teacher}
          pendingSend={pendingSend}
          onPendingSendConsumed={() => setPendingSend(null)}
          sourceNoun="video"
          contextLabels={CONTEXT_LABELS}
        />
        <ReaderNotesPanel
          book={book}
          notebooks={notebooks}
          notes={notes}
          noteTypes={noteTypes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          linkVersion={linkVersion}
          viewRequest={viewRequest}
          open={notesOpen}
          onClose={() => setSideOpen(false)}
          onAskFeedback={toolsOn ? askFeedback : undefined}
          showToast={showToast}
          sourceNoun="video"
        />
      </div>

      {translate && toolsOn && (
        <TranslatePopover
          open
          sourceNoun="video"
          savedItem={translate.kind === 'item'}
          standalone={translate.kind === 'here'}
          rootRef={translatePopoverRef}
          anchor={translate.anchor}
          text={translate.kind === 'item' ? translate.item.text : translate.spot.text}
          sentence={translate.kind === 'item' ? translate.item.sentence : translate.spot.sentence}
          positionLabel={
            translate.kind === 'item' ? translate.item.positionLabel : formatClock(translate.spot.t)
          }
          sourceLanguage={book.language ?? ''}
          targetLanguage={languageSettings.nativeLanguage}
          model={languageSettings.translateModel}
          minTop={popoverTop}
          // Listen toca a frase (ou as frases) no próprio player.
          onListen={() => {
            if (translate.kind === 'item') listenToItem(translate.item)
            else playback.playRange(translate.spot.first, translate.spot.last)
          }}
          onAddToVocabulary={(t) => {
            if (translate.kind === 'item') {
              saveItemTranslation(translate.item, t)
              return
            }
            const { spot } = translate
            setTranslate(null)
            clearSelection()
            void saveToVocabulary(vocabularyDraft(spot, t))
          }}
          onAddToNote={() => {
            const quote =
              translate.kind === 'item'
                ? { text: translate.item.text, page: translate.item.page, label: translate.item.positionLabel }
                : { text: translate.spot.text, page: Math.max(1, Math.round(translate.spot.t)), label: formatClock(translate.spot.t) }
            setTranslate(null)
            clearSelection()
            addQuoteToNote(quote.text, quote.page, quote.label)
          }}
          onAskAi={() => {
            const quote =
              translate.kind === 'item'
                ? { text: translate.item.text, page: translate.item.page, label: translate.item.positionLabel }
                : { text: translate.spot.text, page: Math.max(1, Math.round(translate.spot.t)), label: formatClock(translate.spot.t) }
            setTranslate(null)
            clearSelection()
            askAiAbout(quote.text, quote.page, quote.label)
          }}
          onChangeBookLanguage={changeBookLanguage}
          onChangeTargetLanguage={setNativeLanguage}
          onOpenSettings={() => {
            setTranslate(null)
            onOpenSettingsSection('openrouter')
          }}
          onClose={() => setTranslate(null)}
        />
      )}

      {savedWord && marksEnabled && (
        <SavedWordPopover
          rootRef={savedWordRef}
          anchor={savedWord.anchor}
          term={savedWord.term}
          items={savedWordItems}
          bookId={book.id}
          bookTitles={marks.titles}
          minTop={popoverTop}
          sourceNoun="video"
          // Toca, no próprio player, a frase da ocorrência clicada.
          onListen={() => playback.playRange(savedWord.spot.first, savedWord.spot.last)}
          onTranslateHere={() => {
            const { spot, anchor } = savedWord
            setSavedWord(null)
            setTranslate({ kind: 'here', spot, anchor })
            pauseForTranslate()
          }}
          onAddSentence={() => {
            const { spot } = savedWord
            setSavedWord(null)
            void saveToVocabulary(vocabularyDraft(spot, null))
          }}
          onRemove={handleSavedWordRemove}
          onClose={() => setSavedWord(null)}
        />
      )}

      {vocabSend.modalProps && <SendVocabularyModal {...vocabSend.modalProps} sourceNoun="video" />}

      {retell.modal}

      {quoteModal && (
        <QuoteToNoteModal
          open={quoteModal.open}
          notebooks={notebooks}
          notes={notes}
          noteTypes={noteTypes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          quoteText={quoteModal.quoteText}
          bookTitle={book.title}
          page={quoteModal.page}
          positionLabel={quoteModal.positionLabel}
          bookId={book.id}
          onSaved={quoteModal.onSaved}
          onLinkNote={quoteModal.onLinkNote}
          onClose={quoteModal.onClose}
          sourceNoun="video"
        />
      )}

      {toast}
    </div>
  )
}
