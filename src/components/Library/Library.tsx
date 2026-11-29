import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleNotch, Plus, WarningCircle, Waveform, X, YoutubeLogo } from '@phosphor-icons/react'
import type { Book, Note, Notebook, NoteType } from '../../types'
import { storage } from '../../storage'
import { booksDeleteFile, importBook } from '../../lib/books'
import { ttsClearBook } from '../../lib/speech'
import { filterBooks, showBookFilter } from '../../lib/bookList'
import { LANGUAGE_CODES, languageName, languageTag } from '../../lib/language'
import { getTranslateModel } from '../../lib/languageSettings'
import {
  emitMincerChanged,
  getTranscriptionModel,
  mincerCancel,
  mincerListTranscriptionModels,
  mincerResume,
  splitMincerError,
  type MincerModel,
} from '../../lib/mincer'
import {
  CAPTION_CHOICES_MAX,
  addVideoToLibrary,
  audioCostTitle,
  audioOffer,
  captionLanguageName,
  removeStudyItem,
  studyLineState,
  studyLineText,
  videoStudyRetry,
  type AudioSetup,
  type VideoStudyItem,
} from '../../lib/videoStudy'
import { useConfirm } from '../../hooks/useConfirm'
import { useMincerProgress } from '../../hooks/useMincerJob'
import type { VideoStudyState } from '../../hooks/useVideoStudy'
import {
  countReaderBookChatConversations,
  deleteChatFolderById,
  getReaderChatFolderId,
  unlinkBookFromReaderFolder,
} from '../../hooks/useChat'
import { OPEN_BOOK_KEY } from '../../lib/libraryOpen'
import { unlinkBookFromReaderNote } from '../../lib/readerNoteLink'
import { formatClock } from '../../lib/videoTranscript'
import {
  clearOpenDoc,
  clearOpenDocsFolderId,
  loadDocsFolders,
  loadOpenDocsFolderId,
  pickDocsFolder,
  saveDocsFolders,
  saveOpenDocsFolderId,
  type DocsFolder,
} from '../../lib/docsFolder'
import { DocsReader } from './DocsReader'
import type { SettingsSection } from '../Settings/SettingsModal'
import { EpubReader } from '../Reader/EpubReader'
import { Reader } from '../Reader/Reader'
import { VideoReader } from '../VideoReader/VideoReader'
import styles from './Library.module.css'

export interface LibraryProps {
  notebooks: Notebook[]
  notes: Note[]
  // Tipos de nota (vêm da janela principal): repassados ao Reader.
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
  // Abre o Settings do app (repassado ao chat dos leitores).
  onOpenSettings: () => void
  // Abre o Settings numa seção (repassado aos leitores: "Open Settings" do Translate).
  onOpenSettingsSection: (section: SettingsSection) => void
  // O Mincer está gravando: o Listen dos leitores avisa antes de tocar.
  mincerRecording: boolean
  // Cadernos com a IA desligada: a nota de perfil de língua de um deles não vale
  // para o professor de língua do chat dos leitores.
  disabledNotebookIds: ReadonlySet<string>
  // Vídeos a caminho do Library (o `useVideoStudy` do App): as linhas em
  // preparo e o aviso de quando um fica pronto.
  videoStudy: VideoStudyState
  // Sem chave do OpenRouter: a linha sem legenda pede a chave antes do áudio.
  missingApiKey: boolean
}

// O último aviso de vídeo pronto já mostrado na faixa. Fica no módulo porque o
// Library desmonta ao trocar de modo: o aviso de um vídeo que ficou pronto com
// o Library fechado aparece uma vez, na volta.
let shownReadySeq = 0

// Mesma pasta escolhida duas vezes (Windows: caixa e barra final variam).
function normalizeRoot(root: string): string {
  return root.replace(/[\\/]+$/, '').toLowerCase()
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString()
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Opções do seletor de língua: as da lista e, se o livro veio com outra (o
// metadado do EPUB aceita qualquer língua), a dele, para o valor aparecer.
function languageOptions(current: string): readonly string[] {
  const known: readonly string[] = LANGUAGE_CODES
  return current && !known.includes(current) ? [...known, current] : known
}

// Progresso em % no PDF e no EPUB (no EPUB, `lastPage`/`totalPages` são
// locations, não páginas).
function progressPercent(book: Book): number {
  if (book.totalPages <= 0) return 0
  return Math.min(100, Math.round((book.lastPage / book.totalPages) * 100))
}

// Coluna Progress: o vídeo mostra o tempo ("0:13 of 0:50"), não a %.
function progressText(book: Book): string {
  if (book.lastOpenedAt === null) return '—'
  if (book.format === 'video') {
    return `${formatClock(book.resumeSec, false)} of ${formatClock(book.totalPages, false)}`
  }
  return `${progressPercent(book)}%`
}

// Coluna Length: páginas no PDF, minutos no vídeo (`totalPages` são segundos).
// As locations do EPUB não são uma medida para o usuário.
function lengthText(book: Book): string {
  switch (book.format) {
    case 'pdf':
      return `${book.totalPages} p.`
    case 'epub':
      return '—'
    case 'video':
      return minutesText(book.totalPages)
  }
}

function minutesText(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`
}

interface VideoStudyRowProps {
  item: VideoStudyItem
  // O item ficou pronto e o registro do livro falhou: a mensagem da falha.
  registerError: string | undefined
  // Chave, modelo de transcrição e preço: a oferta de transcrever o áudio.
  audioSetup: AudioSetup
  onOpenSettingsSection: (section: SettingsSection) => void
  onError: (message: string) => void
}

// Linha de um vídeo a caminho do Library: a etapa escrita e o que dá para fazer
// com ele. Não abre nada ao clicar: o vídeo só se abre depois de pronto.
function VideoStudyRow({ item, registerError, audioSetup, onOpenSettingsSection, onError }: VideoStudyRowProps) {
  const progress = useMincerProgress(item.id)
  const [busy, setBusy] = useState(false)
  const state = studyLineState(item, registerError !== undefined)
  const preparing = state === 'queued' || state === 'running' || state === 'finishing'
  // O áudio é oferecido sem legenda e com legenda só em outra língua (não em
  // `choose_language`: o áudio baixado seria o de uma dublagem).
  const audio = state === 'no_captions' || state === 'other_language' ? audioOffer(item, audioSetup) : null
  const current = progress?.current ?? item.progressCurrent
  const total = progress?.total ?? item.progressTotal
  const title = item.video?.title || item.title
  const language = item.video?.language ?? ''
  // O detalhe técnico da falha fica na dica da linha.
  const detail =
    state === 'register_error'
      ? registerError
      : state === 'error' && item.error
        ? (splitMincerError(item.error).detail ?? undefined)
        : undefined

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (e) {
      onError(splitMincerError(e instanceof Error ? e.message : String(e)).message)
    } finally {
      setBusy(false)
    }
  }

  // Volta à fila com a faixa de legenda dada e o modelo de pontuação atual (no
  // modo áudio, com o modelo de transcrição atual).
  function retry(captionLang: string | null) {
    return run(async () => {
      await videoStudyRetry(item.id, {
        mode: item.request.mode,
        captionLang,
        punctuationModel: getTranslateModel(),
        transcriptionModel: item.request.mode === 'audio' ? getTranscriptionModel() : null,
      })
      await emitMincerChanged()
    })
  }

  // Transcreve o áudio com o modelo atual do Settings (numa nova tentativa, a
  // troca de modelo vale).
  function transcribeAudio() {
    return run(async () => {
      await videoStudyRetry(item.id, {
        mode: 'audio',
        captionLang: null,
        punctuationModel: null,
        transcriptionModel: getTranscriptionModel(),
      })
      await emitMincerChanged()
    })
  }

  function transcribeButton(label: string, cost: string | null) {
    return (
      <button
        key="transcribe"
        type="button"
        className={styles.secondary}
        onClick={() => void transcribeAudio()}
        disabled={busy}
        title={audioCostTitle(cost)}
        aria-label={`${label}: ${title}`}
      >
        <Waveform size={14} aria-hidden />
        {label}
      </button>
    )
  }

  function openSettings(section: SettingsSection) {
    return action('Open Settings', () => onOpenSettingsSection(section), styles.secondary, 'settings')
  }

  function resume() {
    return run(async () => {
      await mincerResume(item.id)
      await emitMincerChanged()
    })
  }

  function action(label: string, onClick: () => void, className = styles.secondary, key = label) {
    return (
      <button
        key={key}
        type="button"
        className={className}
        onClick={onClick}
        disabled={busy}
        aria-label={`${label}: ${title}`}
      >
        {label}
      </button>
    )
  }

  function actions() {
    const remove = action('Remove', () => void run(() => removeStudyItem(item)), styles.danger)
    switch (state) {
      case 'queued':
      case 'running':
        return action('Cancel', () => void run(() => mincerCancel(item.id)))
      case 'finishing':
        return null
      case 'register_error':
        return [action('Try again', () => void retry(item.request.captionLang)), remove]
      case 'other_language':
        return [
          ...item.languages
            .slice(0, CAPTION_CHOICES_MAX)
            .map((key) =>
              action(`Use ${captionLanguageName(key)} captions`, () => void retry(key), styles.secondary, key),
            ),
          audio?.kind === 'ready' && transcribeButton(`Transcribe audio · about ${audio.minutes} min`, audio.cost),
          remove,
        ]
      case 'choose_language':
        return [
          ...item.languages.map((key) =>
            action(captionLanguageName(key), () => void retry(key), styles.secondary, key),
          ),
          remove,
        ]
      case 'no_captions':
        if (audio?.kind === 'ready') return [transcribeButton('Transcribe audio', audio.cost), remove]
        return [openSettings(audio?.kind === 'no_key' ? 'openrouter' : 'mincer'), remove]
      case 'live':
        return remove
      case 'error':
        // A falha do áudio costuma ser do modelo: a nova tentativa usa o atual.
        if (item.request.mode === 'audio') {
          return [
            action('Try again', () => void transcribeAudio()),
            openSettings(audioSetup.hasKey ? 'mincer' : 'openrouter'),
            remove,
          ]
        }
        // Um `done` sem desfecho lido não volta pelo Resume do Mincer: refaz o pedido.
        if (item.status === 'done') return [action('Try again', () => void retry(item.request.captionLang)), remove]
        return [action('Try again', () => void resume()), remove]
      case 'interrupted':
        return [action('Resume', () => void resume()), remove]
    }
  }

  return (
    <tr>
      <td className={styles.cellTitle}>
        <div className={styles.studyTitle} title={title}>
          <span className={`${styles.formatBadge} ${styles.formatBadgeVideo}`}>video</span>
          {title}
        </div>
        <div
          className={preparing ? styles.studyState : `${styles.studyState} ${styles.studyStateWarn}`}
          title={detail}
          aria-live="polite"
        >
          {preparing ? (
            <CircleNotch size={13} className={`${styles.studyStateIcon} ${styles.studySpin}`} aria-hidden />
          ) : (
            <WarningCircle size={13} className={styles.studyStateIcon} aria-hidden />
          )}
          <span>{studyLineText(item, progress, registerError !== undefined, audio)}</span>
        </div>
        {state === 'running' && total > 1 && (
          <div
            className={styles.studyBar}
            role="progressbar"
            aria-label="Progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={current}
          >
            <div className={styles.studyBarFill} style={{ width: `${Math.min(100, (current / total) * 100)}%` }} />
          </div>
        )}
      </td>
      <td className={styles.cellAuthor}>{item.video?.channel || '—'}</td>
      <td className={styles.cellMeta}>
        <span className={styles.languageBadge} title={language ? languageName(language) : 'Language not set'}>
          {languageTag(language)}
        </span>
      </td>
      <td className={styles.cellMeta}>{item.video ? minutesText(item.video.durationSec) : '—'}</td>
      <td className={styles.cellMeta}>—</td>
      <td className={styles.cellMeta}>{formatDate(item.createdAt)}</td>
      <td className={styles.cellMeta}>—</td>
      <td className={styles.cellActions}>
        <div className={styles.studyActions}>{actions()}</div>
      </td>
    </tr>
  )
}

export function Library({
  notebooks,
  notes,
  noteTypes,
  onCreateNotebook,
  onCreateNote,
  onSaveNote,
  onOpenSettings,
  onOpenSettingsSection,
  mincerRecording,
  disabledNotebookIds,
  videoStudy,
  missingApiKey,
}: LibraryProps) {
  const [books, setBooks] = useState<Book[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  // Painel do "Add video" (no próprio Library, sem modal).
  const [addVideoOpen, setAddVideoOpen] = useState(false)
  const [videoLink, setVideoLink] = useState('')
  const [addingVideo, setAddingVideo] = useState(false)
  const [addVideoError, setAddVideoError] = useState<{ message: string; openBookId?: string } | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [openBook, setOpenBook] = useState<Book | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [titleDraft, setTitleDraft] = useState('')
  const [authorDraft, setAuthorDraft] = useState('')
  const [languageDraft, setLanguageDraft] = useState('')
  // "Change"/"Choose" da faixa do import abrem a edição com o foco na língua.
  const focusLanguageRef = useRef(false)
  const languageSelectRef = useRef<HTMLSelectElement>(null)
  // Faixa de aviso do último import ou do último vídeo pronto (some em 12 s, ao
  // fechar ou no aviso seguinte). `book` null é um recado só de texto.
  const [importNotice, setImportNotice] = useState<{
    book: { id: string; title: string; language: string; video: boolean } | null
    notes: string[]
  } | null>(null)
  const [bookFilter, setBookFilter] = useState('')
  // Pastas de documentação .md: persistidas em localStorage (id + root +
  // alias); o DocsReader abre como um modo próprio, como o Reader dos livros,
  // e é retomado ao voltar ao Library (mesmo regime do OPEN_BOOK_KEY).
  const [docsFolders, setDocsFolders] = useState<DocsFolder[]>(() =>
    loadDocsFolders(),
  )
  const [openDocsId, setOpenDocsId] = useState<string | null>(() =>
    loadOpenDocsFolderId(),
  )
  // Pasta recém-escolhida aguardando a confirmação do alias (Enter confirma).
  const [pendingDocsRoot, setPendingDocsRoot] = useState<string | null>(null)
  const [aliasDraft, setAliasDraft] = useState('')
  const [renamingDocsId, setRenamingDocsId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const { confirm, modal: confirmModal } = useConfirm()

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const loaded = await storage.getBooks()
        if (cancelled) return
        setBooks(loaded)
        const savedId = localStorage.getItem(OPEN_BOOK_KEY)
        if (savedId) {
          // Livro removido desde então: cai na lista e limpa o estado salvo.
          // Arquivo ausente no disco é coberto pelo estado de erro do Reader.
          const saved = loaded.find((b) => b.id === savedId)
          if (saved) setOpenBook(saved)
          else localStorage.removeItem(OPEN_BOOK_KEY)
        }
      } catch (e) {
        if (!cancelled) {
          setErrorMessage(e instanceof Error ? e.message : String(e))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  function handleBookChange(updated: Book) {
    setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)))
    setOpenBook((prev) => (prev && prev.id === updated.id ? updated : prev))
  }

  // A língua do livro aberto mudou (detecção na primeira abertura ou "Change"
  // do popover): o leitor recebe o livro novo, e a barra e as abas reagem na hora.
  function handleBookLanguageChange(bookId: string, language: string) {
    setBooks((prev) => prev.map((b) => (b.id === bookId ? { ...b, language } : b)))
    setOpenBook((prev) => (prev && prev.id === bookId ? { ...prev, language } : prev))
  }

  useEffect(() => {
    if (!importNotice) return
    const timer = window.setTimeout(() => setImportNotice(null), 12_000)
    return () => window.clearTimeout(timer)
  }, [importNotice])

  // Um vídeo virou livro (useVideoStudy): entra na lista. O livro que já está
  // em memória fica como está, para não perder o que um leitor acabou de mudar.
  const booksRevisionRef = useRef(videoStudy.booksRevision)
  useEffect(() => {
    if (videoStudy.booksRevision === booksRevisionRef.current) return
    booksRevisionRef.current = videoStudy.booksRevision
    let cancelled = false
    void storage
      .getBooks()
      .then((loaded) => {
        if (cancelled) return
        setBooks((prev) => {
          const known = new Map(prev.map((b) => [b.id, b]))
          return loaded.map((b) => known.get(b.id) ?? b)
        })
      })
      .catch((e) => {
        if (!cancelled) setErrorMessage(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [videoStudy.booksRevision])

  useEffect(() => {
    const ready = videoStudy.lastReady
    if (!ready || ready.seq <= shownReadySeq) return
    shownReadySeq = ready.seq
    setImportNotice({
      book: { id: ready.bookId, title: ready.title, language: ready.language, video: true },
      notes: ready.notes,
    })
  }, [videoStudy.lastReady])

  // Catálogo dos modelos de transcrição, pelo preço que a linha sem legenda
  // mostra. Lido uma vez, só quando alguma linha oferece o áudio; falhou, o
  // custo fica desconhecido.
  const [transcriptionModels, setTranscriptionModels] = useState<MincerModel[] | null>(null)
  const offersAudio = videoStudy.items.some(
    (item) => item.status === 'done' && (item.outcome === 'no_captions' || item.outcome === 'other_language'),
  )
  useEffect(() => {
    if (!offersAudio || missingApiKey || transcriptionModels) return
    let cancelled = false
    mincerListTranscriptionModels()
      .then((models) => {
        if (!cancelled) setTranscriptionModels(models)
      })
      .catch(() => {
        if (!cancelled) setTranscriptionModels([])
      })
    return () => {
      cancelled = true
    }
  }, [offersAudio, missingApiKey, transcriptionModels])

  useEffect(() => {
    if (!editingId || !focusLanguageRef.current) return
    focusLanguageRef.current = false
    languageSelectRef.current?.focus()
  }, [editingId])

  async function handleImport() {
    setErrorMessage(null)
    setImportNotice(null)
    setImporting(true)
    try {
      const book = await importBook()
      if (book) {
        setBooks((prev) => [book, ...prev])
        setImportNotice({
          book: { id: book.id, title: book.title, language: book.language ?? '', video: false },
          notes: [],
        })
      }
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setImporting(false)
    }
  }

  function closeAddVideo() {
    setAddVideoOpen(false)
    setVideoLink('')
    setAddVideoError(null)
  }

  async function handleAddVideo() {
    if (addingVideo) return
    setAddingVideo(true)
    setAddVideoError(null)
    const result = await addVideoToLibrary(videoLink)
    setAddingVideo(false)
    if (!result.ok) {
      setAddVideoError({ message: result.message, openBookId: result.openBookId })
      return
    }
    closeAddVideo()
    if (result.fromPlaylist) {
      setImportNotice({ book: null, notes: ['Only this video was added, not the playlist.'] })
    }
  }

  function startEdit(book: Book, focusLanguage = false) {
    focusLanguageRef.current = focusLanguage
    setEditingId(book.id)
    setTitleDraft(book.title)
    setAuthorDraft(book.author ?? '')
    setLanguageDraft(book.language ?? '')
  }

  function cancelEdit() {
    setEditingId(null)
    setTitleDraft('')
    setAuthorDraft('')
    setLanguageDraft('')
  }

  async function saveEdit(book: Book) {
    const title = titleDraft.trim() || book.title
    const author = authorDraft.trim() || null
    // Língua nunca verificada (null) e "—" escolhido ('') são o mesmo para o
    // usuário: só grava quando ele mudou de fato.
    const languageChanged = (book.language ?? '') !== languageDraft
    const updated = { ...book, title, author, language: languageChanged ? languageDraft : book.language }
    try {
      await storage.saveBook(updated)
      if (languageChanged) await storage.setBookLanguage(book.id, languageDraft)
      handleBookChange(updated)
      cancelEdit()
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : String(e))
    }
  }

  // Devolve se o livro saiu da Library.
  async function handleDelete(book: Book): Promise<boolean> {
    // O que vai junto com o livro, para a confirmação dizer.
    const conversations = plural(
      countReaderBookChatConversations(book.id),
      'chat conversation',
    )
    let message: string
    if (book.format === 'video') {
      message = `Delete "${book.title}"? This also deletes its transcript, its vocabulary list and ${conversations}. Quotes already saved in your notes, and vocabulary already sent to a note, are kept.`
    } else {
      const highlightCount = await storage
        .getHighlights(book.id)
        .then((list) => list.length)
        .catch(() => null)
      const highlights =
        highlightCount === null ? 'highlights' : plural(highlightCount, 'highlight')
      message = `Delete "${book.title}"? This also deletes its ${highlights} and ${conversations}. Its vocabulary list and saved audio are deleted too. Quotes already saved in your notes, and vocabulary already sent to a note, are kept.`
    }
    const label = book.format === 'video' ? 'Delete video' : 'Delete book'
    const ok = await confirm(message, {
      title: label,
      confirmLabel: label,
      cancelLabel: 'Cancel',
      destructive: true,
    })
    if (!ok) return false
    setErrorMessage(null)
    try {
      await booksDeleteFile(book.filePath)
      // O áudio guardado do livro (Listen). Falha aqui não impede apagar o livro.
      await ttsClearBook(book.id).catch((err) => console.error('failed to delete the book audio', err))
      await storage.deleteBook(book.id)
      // Cascata: a PASTA de chat do leitor deste livro (com todas as
      // conversas) é REMOVIDA junto com o livro (decisão explícita — sem
      // pasta órfã no Chat). Seguro na mesma janela: no modo Library nenhum
      // useChat está montado (ver comentário de deleteChatFolderById). O
      // unlink roda mesmo sem pasta existente, limpando links órfãos.
      const linkedFolderId = getReaderChatFolderId(book.id)
      if (linkedFolderId) deleteChatFolderById(linkedFolderId)
      unlinkBookFromReaderFolder(book.id)
      // Vínculo livro→nota da aba Notes: só o LINK é removido — a
      // nota/notebook são conteúdo do usuário e sobrevivem à exclusão do
      // livro (diferente da pasta de chat, exclusiva do livro).
      unlinkBookFromReaderNote(book.id)
      setBooks((prev) => prev.filter((b) => b.id !== book.id))
      return true
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  // "Remove from Library" na tela de livro sem arquivo.
  async function handleRemoveOpenBook(book: Book) {
    if (await handleDelete(book)) closeReader()
  }

  function openReader(book: Book) {
    // Um leitor por vez: a retomada passa a ser deste livro.
    clearOpenDocsFolderId()
    setOpenDocsId(null)
    localStorage.setItem(OPEN_BOOK_KEY, book.id)
    setOpenBook(book)
  }

  function closeReader() {
    localStorage.removeItem(OPEN_BOOK_KEY)
    setOpenBook(null)
  }

  // ─── Pastas de documentação .md ─────────────────────────────────────────
  function updateDocsFolders(next: DocsFolder[]) {
    saveDocsFolders(next)
    setDocsFolders(next)
  }

  async function handlePickDocsFolder() {
    setErrorMessage(null)
    try {
      const root = await pickDocsFolder()
      if (!root) return
      const normalized = normalizeRoot(root)
      const existing = docsFolders.find(
        (f) => normalizeRoot(f.root) === normalized,
      )
      if (existing) {
        setErrorMessage(`This folder is already in the Library as "${existing.alias}".`)
        return
      }
      // Sugestão de alias: nome da pasta (editável antes de confirmar).
      setAliasDraft(
        root.split(/[\\/]/).filter(Boolean).pop() ?? 'Docs',
      )
      setPendingDocsRoot(root)
      setRenamingDocsId(null)
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : String(e))
    }
  }

  function confirmNewDocsFolder() {
    if (!pendingDocsRoot) return
    const alias = aliasDraft.trim() || 'Docs'
    updateDocsFolders([
      ...docsFolders,
      { id: crypto.randomUUID(), root: pendingDocsRoot, alias },
    ])
    setPendingDocsRoot(null)
    setAliasDraft('')
  }

  function cancelNewDocsFolder() {
    setPendingDocsRoot(null)
    setAliasDraft('')
  }

  function startRenameDocs(folder: DocsFolder) {
    setRenameDraft(folder.alias)
    setRenamingDocsId(folder.id)
  }

  function cancelRenameDocs() {
    setRenamingDocsId(null)
    setRenameDraft('')
  }

  function saveRenameDocs(folder: DocsFolder) {
    const alias = renameDraft.trim() || folder.alias
    updateDocsFolders(
      docsFolders.map((f) => (f.id === folder.id ? { ...f, alias } : f)),
    )
    cancelRenameDocs()
  }

  async function handleRemoveDocs(folder: DocsFolder) {
    const ok = await confirm(
      `Remove "${folder.alias}"? The folder on disk is not touched.`,
      { title: 'Remove docs folder', confirmLabel: 'Remove', cancelLabel: 'Cancel' },
    )
    if (!ok) return
    updateDocsFolders(docsFolders.filter((f) => f.id !== folder.id))
    clearOpenDoc(folder.id)
    if (renamingDocsId === folder.id) cancelRenameDocs()
  }

  function openDocsReader(folder: DocsFolder) {
    localStorage.removeItem(OPEN_BOOK_KEY)
    saveOpenDocsFolderId(folder.id)
    setOpenDocsId(folder.id)
  }

  function closeDocsReader() {
    clearOpenDocsFolderId()
    setOpenDocsId(null)
  }

  const visibleBooks = useMemo(() => filterBooks(books, bookFilter), [books, bookFilter])

  // Um modo por vez: a pasta de docs abre no lugar do Library, como o Reader.
  const openDocsFolder = docsFolders.find((f) => f.id === openDocsId)
  if (openDocsFolder) {
    return (
      <DocsReader
        key={openDocsFolder.id}
        folder={openDocsFolder}
        onBack={closeDocsReader}
      />
    )
  }

  // Um leitor por formato: a união discriminada garante em tempo de compilação
  // que cada um só recebe o livro que sabe abrir.
  if (openBook?.format === 'epub') {
    return (
      <>
        <EpubReader
          book={openBook}
          onBack={closeReader}
          onBookChange={handleBookChange}
          onBookLanguageChange={(language) => handleBookLanguageChange(openBook.id, language)}
          onLoadError={() => localStorage.removeItem(OPEN_BOOK_KEY)}
          notebooks={notebooks}
          notes={notes}
          noteTypes={noteTypes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          onOpenSettings={onOpenSettings}
          onOpenSettingsSection={onOpenSettingsSection}
          mincerRecording={mincerRecording}
          disabledNotebookIds={disabledNotebookIds}
          onRemoveBook={() => void handleRemoveOpenBook(openBook)}
        />
        {confirmModal}
      </>
    )
  }

  if (openBook?.format === 'video') {
    return (
      <>
        <VideoReader
          book={openBook}
          onBack={closeReader}
          onBookChange={handleBookChange}
          onBookLanguageChange={(language) => handleBookLanguageChange(openBook.id, language)}
          onLoadError={() => localStorage.removeItem(OPEN_BOOK_KEY)}
          notebooks={notebooks}
          notes={notes}
          noteTypes={noteTypes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          onOpenSettings={onOpenSettings}
          onOpenSettingsSection={onOpenSettingsSection}
          mincerRecording={mincerRecording}
          disabledNotebookIds={disabledNotebookIds}
          onRemoveBook={() => void handleRemoveOpenBook(openBook)}
        />
        {confirmModal}
      </>
    )
  }

  if (openBook?.format === 'pdf') {
    return (
      <>
        <Reader
          book={openBook}
          onBack={closeReader}
          onBookChange={handleBookChange}
          onBookLanguageChange={(language) => handleBookLanguageChange(openBook.id, language)}
          onLoadError={() => localStorage.removeItem(OPEN_BOOK_KEY)}
          notebooks={notebooks}
          notes={notes}
          noteTypes={noteTypes}
          onCreateNotebook={onCreateNotebook}
          onCreateNote={onCreateNote}
          onSaveNote={onSaveNote}
          onOpenSettings={onOpenSettings}
          onOpenSettingsSection={onOpenSettingsSection}
          mincerRecording={mincerRecording}
          disabledNotebookIds={disabledNotebookIds}
          onRemoveBook={() => void handleRemoveOpenBook(openBook)}
        />
        {confirmModal}
      </>
    )
  }

  const noticeBook = importNotice?.book ? books.find((b) => b.id === importNotice.book?.id) : undefined
  const addVideoErrorBook = addVideoError?.openBookId
    ? books.find((b) => b.id === addVideoError.openBookId)
    : undefined
  // O item que já virou livro (a fila ainda não o soltou) não aparece duas vezes.
  const studyItems = videoStudy.items.filter((item) => !books.some((b) => b.id === item.id))
  // O modelo é relido a cada render: a troca no Settings vale na volta.
  const transcriptionModel = getTranscriptionModel()
  const audioSetup: AudioSetup = {
    hasKey: !missingApiKey,
    model: transcriptionModel,
    pricePerSecond: transcriptionModels?.find((m) => m.id === transcriptionModel)?.pricePerSecond ?? null,
  }

  return (
    <div className={styles.library}>
      {confirmModal}
      <header className={styles.header}>
        <h2 className={styles.title}>Library</h2>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => void handlePickDocsFolder()}
          >
            <Plus size={12} aria-hidden />
            Add docs folder
          </button>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => (addVideoOpen ? closeAddVideo() : setAddVideoOpen(true))}
            aria-expanded={addVideoOpen}
          >
            <YoutubeLogo size={14} aria-hidden />
            Add video
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={handleImport}
            disabled={importing}
          >
            {!importing && <Plus size={12} aria-hidden />}
            {importing ? 'Importing…' : 'Import book'}
          </button>
        </div>
      </header>

      {errorMessage && (
        <div className={styles.errorBanner} role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className={styles.dismiss}
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            title="Dismiss"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      <div className={styles.body}>
        {addVideoOpen && (
          <section
            className={styles.addVideo}
            aria-label="Add video"
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeAddVideo()
            }}
          >
            <div className={styles.addVideoRow}>
              <input
                className={`${styles.editInput} ${styles.addVideoInput}`}
                value={videoLink}
                onChange={(e) => {
                  setVideoLink(e.target.value)
                  setAddVideoError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAddVideo()
                }}
                placeholder="Paste a YouTube link"
                aria-label="YouTube link"
                autoFocus
              />
              <button
                type="button"
                className={styles.primary}
                onClick={() => void handleAddVideo()}
                disabled={addingVideo}
              >
                Add
              </button>
              <button
                type="button"
                className={styles.noticeDismiss}
                onClick={closeAddVideo}
                aria-label="Close"
                title="Close"
              >
                <X size={14} aria-hidden />
              </button>
            </div>
            <p className={styles.addVideoHelp}>
              The video plays from YouTube inside Monet, and watching it sends basic data to YouTube. The
              transcript stays with you, even offline. When the video has captions, it takes a few seconds
              and costs nothing.
            </p>
            {addVideoError && (
              <p className={styles.addVideoError} role="alert">
                <span>{addVideoError.message}</span>
                {addVideoErrorBook && (
                  <button
                    type="button"
                    className={styles.noticeAction}
                    onClick={() => openReader(addVideoErrorBook)}
                  >
                    Open
                  </button>
                )}
              </p>
            )}
          </section>
        )}
        {importNotice && (
          <div className={styles.importNotice} role="status">
            <Check size={13} aria-hidden />
            <span className={styles.importNoticeText}>
              {importNotice.book && (
                <>
                  {importNotice.book.video ? 'Added' : 'Imported'} <b>{importNotice.book.title}</b>.{' '}
                  {importNotice.book.language ? (
                    <>
                      Language detected: <b>{languageName(importNotice.book.language)}</b>.
                    </>
                  ) : (
                    'Language not detected.'
                  )}{' '}
                </>
              )}
              {importNotice.notes.join(' ')}
            </span>
            {noticeBook && importNotice.book?.video && (
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => openReader(noticeBook)}
              >
                Open
              </button>
            )}
            {noticeBook && (
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => startEdit(noticeBook, true)}
              >
                {importNotice.book?.language ? 'Change' : 'Choose'}
              </button>
            )}
            <button
              type="button"
              className={styles.noticeDismiss}
              onClick={() => setImportNotice(null)}
              aria-label="Dismiss"
              title="Dismiss"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        )}
        {(pendingDocsRoot !== null || docsFolders.length > 0) && (
          <section className={styles.docsSection} aria-label="Docs folders">
            <h3 className={styles.docsSectionTitle}>Docs folders</h3>
            <ul className={styles.docsList}>
              {docsFolders.map((folder) =>
                renamingDocsId === folder.id ? (
                  <li key={folder.id} className={styles.docsRow}>
                    <input
                      className={`${styles.editInput} ${styles.docsEditInput}`}
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveRenameDocs(folder)
                        if (e.key === 'Escape') cancelRenameDocs()
                      }}
                      aria-label="Docs folder name"
                      autoFocus
                    />
                    <div className={styles.docsActions}>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => saveRenameDocs(folder)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={cancelRenameDocs}
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                ) : (
                  <li
                    key={folder.id}
                    className={`${styles.docsRow} ${styles.docsRowClickable}`}
                    onClick={() => openDocsReader(folder)}
                  >
                    <div className={styles.docsInfo}>
                      <span className={styles.docsAlias}>{folder.alias}</span>
                      <span className={styles.docsPath} title={folder.root}>
                        {folder.root}
                      </span>
                    </div>
                    <div
                      className={styles.docsActions}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={styles.primary}
                        onClick={() => openDocsReader(folder)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => startRenameDocs(folder)}
                        aria-label={`Rename ${folder.alias}`}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className={styles.danger}
                        onClick={() => void handleRemoveDocs(folder)}
                        aria-label={`Remove ${folder.alias}`}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ),
              )}
              {pendingDocsRoot !== null && (
                <li className={styles.docsRow}>
                  <div className={styles.docsPending}>
                    <input
                      className={`${styles.editInput} ${styles.docsEditInput}`}
                      value={aliasDraft}
                      onChange={(e) => setAliasDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') confirmNewDocsFolder()
                        if (e.key === 'Escape') cancelNewDocsFolder()
                      }}
                      aria-label="Docs folder name"
                      autoFocus
                    />
                    <span className={styles.docsPath} title={pendingDocsRoot}>
                      {pendingDocsRoot}
                    </span>
                  </div>
                  <div className={styles.docsActions}>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={confirmNewDocsFolder}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={cancelNewDocsFolder}
                    >
                      Cancel
                    </button>
                  </div>
                </li>
              )}
            </ul>
          </section>
        )}
        {loading ? (
          <ul className={styles.skeletonList} aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className={styles.skeletonRow}>
                <span className={`${styles.skeletonBar} ${styles.skeletonName}`} />
                <span className={`${styles.skeletonBar} ${styles.skeletonMeta}`} />
                <span className={`${styles.skeletonBar} ${styles.skeletonAction}`} />
              </li>
            ))}
          </ul>
        ) : books.length === 0 && studyItems.length === 0 ? (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>No books yet.</p>
            <p className={styles.emptyHelp}>
              Import a PDF or EPUB, or add a YouTube video, to start.
            </p>
          </div>
        ) : (
          <>
          {showBookFilter(books.length, bookFilter) && (
            <input
              type="search"
              className={styles.filterInput}
              placeholder="Filter by title or author…"
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
              aria-label="Filter books"
            />
          )}
          {books.length > 0 && visibleBooks.length === 0 && (
            <p className={styles.filterEmpty}>No books match this filter.</p>
          )}
          <table
            className={styles.table}
            hidden={visibleBooks.length === 0 && studyItems.length === 0}
          >
            <thead>
              <tr>
                <th className={styles.colTitle}>Title</th>
                <th className={styles.colAuthor}>Author</th>
                <th className={styles.colLanguage}>Language</th>
                <th className={styles.colPages}>Length</th>
                <th className={styles.colProgress}>Progress</th>
                <th className={styles.colDate}>Added</th>
                <th className={styles.colDate}>Last opened</th>
                <th className={styles.colActions}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {studyItems.map((item) => (
                <VideoStudyRow
                  key={item.id}
                  item={item}
                  registerError={videoStudy.registerErrors[item.id]}
                  audioSetup={audioSetup}
                  onOpenSettingsSection={onOpenSettingsSection}
                  onError={setErrorMessage}
                />
              ))}
              {visibleBooks.map((book) => {
                const isEditing = editingId === book.id
                return (
                  <tr
                    key={book.id}
                    className={isEditing ? undefined : styles.bookRow}
                    onClick={() => {
                      if (!isEditing) openReader(book)
                    }}
                  >
                    <td className={styles.cellTitle} title={book.title}>
                      {isEditing ? (
                        <input
                          className={styles.editInput}
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveEdit(book)
                            if (e.key === 'Escape') cancelEdit()
                          }}
                          aria-label="Book title"
                          autoFocus
                        />
                      ) : (
                        <>
                          <span
                            className={
                              book.format === 'video'
                                ? `${styles.formatBadge} ${styles.formatBadgeVideo}`
                                : styles.formatBadge
                            }
                          >
                            {book.format}
                          </span>
                          {book.title}
                        </>
                      )}
                    </td>
                    <td className={styles.cellAuthor}>
                      {isEditing ? (
                        <input
                          className={styles.editInput}
                          value={authorDraft}
                          onChange={(e) => setAuthorDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveEdit(book)
                            if (e.key === 'Escape') cancelEdit()
                          }}
                          aria-label="Book author"
                        />
                      ) : (
                        book.author ?? '—'
                      )}
                    </td>
                    <td className={styles.cellMeta}>
                      {isEditing ? (
                        <select
                          ref={languageSelectRef}
                          className={styles.editInput}
                          value={languageDraft}
                          onChange={(e) => setLanguageDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') cancelEdit()
                          }}
                          aria-label="Book language"
                        >
                          <option value="">—</option>
                          {languageOptions(languageDraft).map((code) => (
                            <option key={code} value={code}>
                              {languageName(code)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={styles.languageBadge}
                          title={book.language ? languageName(book.language) : 'Language not set'}
                        >
                          {languageTag(book.language ?? '')}
                        </span>
                      )}
                    </td>
                    <td className={styles.cellMeta}>{lengthText(book)}</td>
                    <td
                      className={`${styles.cellMeta} ${styles.cellProgress}`}
                      title={
                        book.format === 'pdf' && book.lastOpenedAt !== null
                          ? `p. ${book.lastPage} of ${book.totalPages}`
                          : undefined
                      }
                    >
                      {progressText(book)}
                    </td>
                    <td className={styles.cellMeta}>{formatDate(book.addedAt)}</td>
                    <td className={styles.cellMeta}>
                      {book.lastOpenedAt === null
                        ? 'Never'
                        : formatDate(book.lastOpenedAt)}
                    </td>
                    <td
                      className={styles.cellActions}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            className={styles.secondary}
                            onClick={() => void saveEdit(book)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className={styles.secondary}
                            onClick={cancelEdit}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.primary}
                            onClick={() => openReader(book)}
                            aria-label={`Open ${book.title}`}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            className={styles.secondary}
                            onClick={() => startEdit(book)}
                            aria-label={`Edit ${book.title}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={styles.danger}
                            onClick={() => void handleDelete(book)}
                            aria-label={`Delete ${book.title}`}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </>
        )}
      </div>
    </div>
  )
}
