import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Plus, X } from '@phosphor-icons/react'
import type { BookQuote, Note, NoteType, Notebook } from '../../types'
import { appendQuoteToContent, buildQuoteBlock } from '../../lib/bookQuotes'
import { NoteTypePicker } from '../NoteTypes/NoteTypePicker'
import styles from './QuoteToNoteModal.module.css'

const LAST_NOTEBOOK_KEY = 'monet:quote-save-last-notebook-id'

interface QuoteToNoteModalBaseProps {
  open: boolean
  notebooks: Notebook[]
  notes: Note[]
  // Tipos de nota (vêm da janela principal): o escolhido aqui vale para a
  // nota nova criada pela citação.
  noteTypes: NoteType[]
  onCreateNotebook: (name: string) => Promise<Notebook>
  // `requestId` fica no 4º lugar (mesma assinatura do Chat) e o `typeId` no 5º.
  onCreateNote: (
    notebookId: string,
    title: string,
    content: string,
    requestId?: string,
    typeId?: string | null
  ) => Promise<Note>
  onSaveNote: (note: Note) => Promise<void>
  onClose: () => void
}

// Modo de sempre: grava a citação na nota escolhida.
interface QuoteModeProps {
  onPickDestination?: undefined
  quoteText: string
  bookTitle: string
  // Ordinal de leitura gravado no BookQuote (página no PDF, location no EPUB).
  page: number
  // Rótulo de posição exibido na citação, já formatado pelo leitor.
  positionLabel: string
  bookId: string
  onSaved: (quote: BookQuote) => void
  // Checkbox "Send future quotes from this book here" do sucesso: vincula a
  // nota ao livro ao fechar o modal.
  onLinkNote: (notebookId: string, noteId: string) => void
  // De onde vem a citação: os textos falam em "book" (padrão) ou em "video".
  sourceNoun?: 'book' | 'video'
}

// Modo "escolher destino": os mesmos dois passos (caderno e nota, ou nota nova
// com título), mas nada é escrito. A nota escolhida (ou a recém-criada, vazia)
// volta por `onPickDestination` e o modal fecha, sem a tela de sucesso.
interface DestinationModeProps {
  onPickDestination: (notebookId: string, note: Note) => void
}

export type QuoteToNoteModalProps = QuoteToNoteModalBaseProps &
  (QuoteModeProps | DestinationModeProps)

type Stage =
  | { kind: 'notebook-select' }
  | { kind: 'notebook-empty-create' }
  | { kind: 'note-select'; notebookId: string }
  | { kind: 'new-note-title'; notebookId: string }
  | { kind: 'saving'; notebookId: string }
  | {
      kind: 'success'
      notebookId: string
      notebookName: string
      noteId: string
      noteTitle: string
      truncated: boolean
    }
  | {
      kind: 'error'
      message: string
      retry: () => void
    }

// O último caderno em que uma citação foi guardada (o Send vocabulary parte dele).
export function loadLastNotebookId(): string | null {
  try {
    const raw = localStorage.getItem(LAST_NOTEBOOK_KEY)
    return raw && raw.length > 0 ? raw : null
  } catch {
    return null
  }
}

function saveLastNotebookId(id: string): void {
  try {
    localStorage.setItem(LAST_NOTEBOOK_KEY, id)
  } catch (err) {
    console.error('failed to persist last notebook id', err)
  }
}

export function QuoteToNoteModal(props: QuoteToNoteModalProps) {
  const {
    open,
    notebooks,
    notes,
    noteTypes,
    onCreateNotebook,
    onCreateNote,
    onSaveNote,
    onClose,
  } = props
  // Os campos da citação só existem no modo de sempre.
  const quote = props.onPickDestination ? null : props
  const sourceNoun = quote?.sourceNoun ?? 'book'
  const [stage, setStage] = useState<Stage>(() => initialStage(notebooks.length))
  const [newNotebookName, setNewNotebookName] = useState('')
  const [newNoteTitle, setNewNoteTitle] = useState('')
  const [titleError, setTitleError] = useState<string | null>(null)
  const [recentlyPickedNotebookId, setRecentlyPickedNotebookId] = useState<
    string | null
  >(null)
  // Tipo que será aplicado à nota nova criada por esta citação.
  const [pendingTypeId, setPendingTypeId] = useState<string | null>(null)
  const [sendHere, setSendHere] = useState(false)

  const newNotebookInputRef = useRef<HTMLInputElement | null>(null)
  const newNoteTitleInputRef = useRef<HTMLInputElement | null>(null)

  function initialStage(notebookCount: number): Stage {
    if (notebookCount === 0) return { kind: 'notebook-empty-create' }
    return { kind: 'notebook-select' }
  }

  useEffect(() => {
    if (!open) return
    setStage(initialStage(notebooks.length))
    setNewNotebookName('')
    setNewNoteTitle('')
    setTitleError(null)
    setRecentlyPickedNotebookId(null)
    setSendHere(false)
  }, [open, notebooks.length])

  useEffect(() => {
    if (!open) return
    if (stage.kind === 'notebook-empty-create') {
      newNotebookInputRef.current?.focus()
    } else if (stage.kind === 'new-note-title') {
      newNoteTitleInputRef.current?.focus()
    }
  }, [open, stage.kind])

  // Toda saída do modal passa por aqui: no sucesso, aplica o checkbox
  // "Send future quotes from this book here".
  function handleClose() {
    if (quote && stage.kind === 'success' && sendHere) {
      quote.onLinkNote(stage.notebookId, stage.noteId)
    }
    onClose()
  }
  const handleCloseRef = useRef(handleClose)
  handleCloseRef.current = handleClose

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') handleCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const lastNotebookId = useMemo(() => {
    if (!open) return null
    const stored = loadLastNotebookId()
    if (!stored) return null
    return notebooks.some((n) => n.id === stored) ? stored : null
  }, [open, notebooks])

  const orderedNotebooks = useMemo(() => {
    if (!lastNotebookId) return notebooks
    const last = notebooks.find((n) => n.id === lastNotebookId)
    if (!last) return notebooks
    return [last, ...notebooks.filter((n) => n.id !== lastNotebookId)]
  }, [notebooks, lastNotebookId])

  const selectedNotebookId =
    stage.kind === 'note-select' ||
    stage.kind === 'new-note-title' ||
    stage.kind === 'saving'
      ? stage.notebookId
      : null

  const selectedNotebookName = selectedNotebookId
    ? (notebooks.find((n) => n.id === selectedNotebookId)?.name ?? '')
    : ''

  const notesOfSelected = useMemo(() => {
    if (!selectedNotebookId) return []
    return notes.filter((n) => n.notebookId === selectedNotebookId)
  }, [notes, selectedNotebookId])

  if (!open) return null

  async function handleCreateNotebookFromEmpty() {
    const name = newNotebookName.trim()
    if (!name) return
    try {
      const nb = await onCreateNotebook(name)
      setNewNotebookName('')
      setStage({ kind: 'new-note-title', notebookId: nb.id })
    } catch (err) {
      setStage({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to create notebook.',
        retry: () => setStage({ kind: 'notebook-empty-create' }),
      })
    }
  }

  async function appendToExistingNote(notebookId: string, note: Note) {
    if (!quote) {
      props.onPickDestination?.(notebookId, note)
      onClose()
      return
    }
    setStage({ kind: 'saving', notebookId })
    const { content: block, truncated } = buildQuoteBlock(
      quote.quoteText,
      quote.bookTitle,
      quote.positionLabel,
    )
    const newContent = appendQuoteToContent(note.content, block)
    try {
      await onSaveNote({
        ...note,
        content: newContent,
        updatedAt: Date.now(),
      })
      const saved: BookQuote = {
        id: crypto.randomUUID(),
        bookId: quote.bookId,
        page: quote.page,
        text: quote.quoteText,
        targetNoteId: note.id,
        createdAt: Date.now(),
      }
      saveLastNotebookId(notebookId)
      const nb = notebooks.find((n) => n.id === notebookId)
      setStage({
        kind: 'success',
        notebookId,
        notebookName: nb?.name ?? '',
        noteId: note.id,
        noteTitle: note.title.trim() || 'Untitled',
        truncated,
      })
      quote.onSaved(saved)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save quote to note.'
      setStage({
        kind: 'error',
        message,
        retry: () => void appendToExistingNote(notebookId, note),
      })
    }
  }

  async function createAndSaveNewNote(notebookId: string, title: string) {
    if (!quote) {
      // Modo destino: a nota nasce vazia; quem escolheu o destino escreve nela.
      setStage({ kind: 'saving', notebookId })
      try {
        const note = await onCreateNote(notebookId, title, '', undefined, pendingTypeId)
        props.onPickDestination?.(notebookId, note)
        onClose()
      } catch (err) {
        setStage({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Failed to create note.',
          retry: () => void createAndSaveNewNote(notebookId, title),
        })
      }
      return
    }
    setStage({ kind: 'saving', notebookId })
    const { content: block, truncated } = buildQuoteBlock(
      quote.quoteText,
      quote.bookTitle,
      quote.positionLabel,
    )
    try {
      // O 4º parâmetro é o `requestId` (a assinatura do Chat) — aqui não existe.
      const note = await onCreateNote(notebookId, title, block, undefined, pendingTypeId)
      const saved: BookQuote = {
        id: crypto.randomUUID(),
        bookId: quote.bookId,
        page: quote.page,
        text: quote.quoteText,
        targetNoteId: note.id,
        createdAt: Date.now(),
      }
      saveLastNotebookId(notebookId)
      const nb = notebooks.find((n) => n.id === notebookId)
      setStage({
        kind: 'success',
        notebookId,
        notebookName: nb?.name ?? '',
        noteId: note.id,
        noteTitle: note.title.trim() || title,
        truncated,
      })
      quote.onSaved(saved)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to create note.'
      setStage({
        kind: 'error',
        message,
        retry: () => void createAndSaveNewNote(notebookId, title),
      })
    }
  }

  function handleConfirmNewNoteTitle(notebookId: string) {
    const title = newNoteTitle.trim()
    if (!title) {
      setTitleError('Please enter a title for the new note.')
      return
    }
    setTitleError(null)
    void createAndSaveNewNote(notebookId, title)
  }

  function renderStage() {
    if (stage.kind === 'notebook-empty-create') {
      return (
        <div className={styles.body}>
          <p className={styles.emptyTitle}>You have no notebooks yet</p>
          <p className={styles.emptyHelp}>
            {quote
              ? 'Create a notebook to save this quote as a note.'
              : 'Create a notebook to put the note in.'}
          </p>
          <input
            ref={newNotebookInputRef}
            className={styles.input}
            value={newNotebookName}
            onChange={(e) => setNewNotebookName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateNotebookFromEmpty()
            }}
            placeholder="Notebook name"
            aria-label="Notebook name"
          />
          <div className={styles.footerActions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={handleClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={handleCreateNotebookFromEmpty}
              disabled={newNotebookName.trim().length === 0}
            >
              Create notebook
            </button>
          </div>
        </div>
      )
    }

    if (stage.kind === 'notebook-select') {
      return (
        <div className={styles.body}>
          <p className={styles.stepLabel}>Step 1 of 2 · Choose a notebook</p>
          <ul className={styles.list} role="listbox">
            {orderedNotebooks.map((nb) => {
              const isLast = nb.id === lastNotebookId
              const isPicked = nb.id === recentlyPickedNotebookId
              const cls = [styles.listItem]
              if (isLast) cls.push(styles.listItemHighlight)
              if (isPicked) cls.push(styles.listItemPicked)
              return (
                <li key={nb.id}>
                  <button
                    type="button"
                    className={cls.join(' ')}
                    onClick={() => {
                      setRecentlyPickedNotebookId(nb.id)
                      setStage({ kind: 'note-select', notebookId: nb.id })
                    }}
                    aria-selected={isPicked}
                  >
                    <span className={styles.listItemLabel}>{nb.name}</span>
                    {isLast && <span className={styles.pillLast}>Last used</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )
    }

    if (stage.kind === 'note-select') {
      const notebookId = stage.notebookId
      return (
        <div className={styles.body}>
          <div className={styles.breadcrumb}>
            <button
              type="button"
              className={styles.linkBack}
              onClick={() => setStage({ kind: 'notebook-select' })}
              aria-label="Go back to notebook selection"
            >
              <ArrowLeft size={12} aria-hidden />
              Back
            </button>
            <span className={styles.breadcrumbName}>{selectedNotebookName}</span>
          </div>
          <p className={styles.stepLabel}>Step 2 of 2 · Choose a note</p>
          <ul className={styles.list} role="listbox">
            <li>
              <button
                type="button"
                className={`${styles.listItem} ${styles.listItemCreate}`}
                onClick={() => setStage({ kind: 'new-note-title', notebookId })}
              >
                <Plus size={13} aria-hidden />
                <span className={styles.listItemLabel}>Create new note</span>
              </button>
            </li>
            {notesOfSelected.length === 0 ? (
              <li className={styles.muted}>This notebook has no notes yet.</li>
            ) : (
              notesOfSelected.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={styles.listItem}
                    onClick={() => void appendToExistingNote(notebookId, n)}
                  >
                    <span className={styles.listItemLabel}>
                      {n.title.trim() || 'Untitled'}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )
    }

    if (stage.kind === 'new-note-title') {
      const notebookId = stage.notebookId
      return (
        <div className={styles.body}>
          <div className={styles.breadcrumb}>
            <button
              type="button"
              className={styles.linkBack}
              onClick={() => {
                setNewNoteTitle('')
                setTitleError(null)
                setStage({ kind: 'note-select', notebookId })
              }}
              aria-label="Cancel note creation"
            >
              <ArrowLeft size={12} aria-hidden />
              Back
            </button>
            <span className={styles.breadcrumbName}>{selectedNotebookName}</span>
          </div>
          <p className={styles.stepLabel}>New note title</p>
          <input
            ref={newNoteTitleInputRef}
            className={styles.input}
            value={newNoteTitle}
            onChange={(e) => {
              setNewNoteTitle(e.target.value)
              if (titleError) setTitleError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleConfirmNewNoteTitle(notebookId)
            }}
            placeholder={quote ? `e.g.: Quotes from this ${sourceNoun}` : 'Note title'}
            aria-label="New note title"
            aria-invalid={!!titleError}
          />
          {titleError && (
            <p className={styles.errorMsg} role="alert">
              {titleError}
            </p>
          )}
          {/* Tipo da nota que vai ser criada. Sem "Manage types…": os tipos se
              gerenciam na janela principal. */}
          <div className={styles.typeRow}>
            <NoteTypePicker
              types={noteTypes}
              type={noteTypes.find((t) => t.id === pendingTypeId) ?? null}
              onChange={(id) => setPendingTypeId(id)}
            />
          </div>
          <div className={styles.footerActions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => {
                setNewNoteTitle('')
                setTitleError(null)
                setStage({ kind: 'note-select', notebookId })
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => handleConfirmNewNoteTitle(notebookId)}
            >
              {quote ? 'Create and save' : 'Create note'}
            </button>
          </div>
        </div>
      )
    }

    if (stage.kind === 'saving') {
      return (
        <div className={styles.body}>
          <p className={styles.stepLabel}>Saving…</p>
          <div className={styles.savingDots} aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        </div>
      )
    }

    if (stage.kind === 'success') {
      return (
        <div className={styles.body}>
          <p className={styles.successTitle}>Quote saved</p>
          <p className={styles.successHelp}>
            Added to{' '}
            <span className={styles.targetNotebook}>{stage.notebookName}</span>
            {' / '}
            <span className={styles.targetNote}>{stage.noteTitle}</span>.
          </p>
          {stage.truncated && (
            <p className={styles.errorMsg}>
              Excerpt truncated for the blockquote.
            </p>
          )}
          <label className={styles.sendHere}>
            <input
              type="checkbox"
              checked={sendHere}
              onChange={(e) => setSendHere(e.target.checked)}
            />
            Send future quotes from this {sourceNoun} here
          </label>
          <div className={styles.footerActions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={handleClose}
            >
              Close
            </button>
          </div>
        </div>
      )
    }

    if (stage.kind === 'error') {
      return (
        <div className={styles.body}>
          <p className={styles.errorTitle}>Could not save</p>
          <p className={styles.errorBody}>{stage.message}</p>
          <div className={styles.footerActions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={handleClose}
            >
              Close
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={stage.retry}
            >
              Try again
            </button>
          </div>
        </div>
      )
    }

    return null
  }

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={quote ? 'Add quote to a note' : 'Choose a note'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div className={styles.modal}>
        <header className={styles.header}>
          <h2 className={styles.title}>{quote ? 'Add quote to note' : 'Choose a note'}</h2>
          <button
            type="button"
            className={styles.close}
            onClick={handleClose}
            aria-label="Close"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        {renderStage()}
      </div>
    </div>,
    document.body,
  )
}
