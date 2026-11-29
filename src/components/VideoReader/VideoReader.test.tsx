import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book, Note, Notebook, VideoBook, VocabularyItem } from '../../types'
import { setReaderNoteLink } from '../../lib/readerNoteLink'
import type { VideoPlayer, VideoPlayerOptions, VideoPlayerSnapshot } from '../../lib/videoPlayer'
import type { VideoFile, VideoWordTuple } from '../../lib/videoTranscript'
import type { QuoteToNoteModal } from '../Reader/QuoteToNoteModal'
import type { ReaderChatPanel } from '../Reader/ReaderChatPanel'
import type { ReaderNotesPanel } from '../Reader/ReaderNotesPanel'
import type { TranslatePopover } from '../LanguageTools/TranslatePopover'

// O leitor inteiro com o player, o arquivo e o banco de mentira: confere a
// ligação entre as partes (o que aparece em cada estado e o que cada clique pede
// ao player). Medidas de tela não existem aqui. Todo texto e id é inventado.
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  readFile: vi.fn(),
  saveBook: vi.fn(),
  saveQuote: vi.fn(),
  openUrl: vi.fn(),
  getBookVocabulary: vi.fn(),
  getVocabularyByLanguage: vi.fn(),
  getBooks: vi.fn(),
  saveVocabularyItem: vi.fn(),
  deleteVocabularyItem: vi.fn(),
  setVocabularySent: vi.fn(),
  setBookLanguage: vi.fn(),
}))

// O que o leitor entregou por último ao Chat, às Notes e ao modal de citação.
const seen = vi.hoisted(() => ({
  chat: null as ComponentProps<typeof ReaderChatPanel> | null,
  notes: null as ComponentProps<typeof ReaderNotesPanel> | null,
  quoteModal: null as ComponentProps<typeof QuoteToNoteModal> | null,
  translate: null as ComponentProps<typeof TranslatePopover> | null,
}))

vi.mock('../../lib/youtubeFramePlayer', () => ({ createYoutubeFramePlayer: mocks.create }))
vi.mock('../../lib/books', () => ({ booksReadFile: mocks.readFile }))
vi.mock('../../storage', () => ({
  storage: {
    saveBook: mocks.saveBook,
    saveQuote: mocks.saveQuote,
    getBookVocabulary: mocks.getBookVocabulary,
    getVocabularyByLanguage: mocks.getVocabularyByLanguage,
    getBooks: mocks.getBooks,
    saveVocabularyItem: mocks.saveVocabularyItem,
    deleteVocabularyItem: mocks.deleteVocabularyItem,
    setVocabularySent: mocks.setVocabularySent,
    setBookLanguage: mocks.setBookLanguage,
  },
}))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: mocks.openUrl }))
// As colunas da direita e o modal de citação têm os seus testes, e pesam (o chat,
// o editor): aqui ficam no lugar deles peças que só guardam o que receberam.
vi.mock('../Reader/ReaderChatPanel', () => ({
  ReaderChatPanel: (props: ComponentProps<typeof ReaderChatPanel>) => {
    seen.chat = props
    return <aside data-test-panel="chat" data-open={String(props.open)} />
  },
}))
vi.mock('../Reader/ReaderNotesPanel', () => ({
  ReaderNotesPanel: (props: ComponentProps<typeof ReaderNotesPanel>) => {
    seen.notes = props
    return <aside data-test-panel="notes" data-open={String(props.open)} />
  },
}))
vi.mock('../Reader/QuoteToNoteModal', () => ({
  QuoteToNoteModal: (props: ComponentProps<typeof QuoteToNoteModal>) => {
    seen.quoteModal = props
    return <div data-test-quote-modal />
  },
}))

// O Translate pede a tradução à IA: aqui fica uma peça que só guarda o que recebeu.
vi.mock('../LanguageTools/TranslatePopover', () => ({
  TranslatePopover: (props: ComponentProps<typeof TranslatePopover>) => {
    seen.translate = props
    return <div data-test-translate />
  },
}))

import { VideoReader } from './VideoReader'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface FakePlayer extends VideoPlayer {
  options: VideoPlayerOptions
  play: ReturnType<typeof vi.fn<() => void>>
  pause: ReturnType<typeof vi.fn<() => void>>
  seek: ReturnType<typeof vi.fn<(seconds: number) => void>>
  setRate: ReturnType<typeof vi.fn<(rate: number) => void>>
  destroy: ReturnType<typeof vi.fn<() => void>>
  emit(patch: Partial<VideoPlayerSnapshot>): void
}

let players: FakePlayer[]

function fakePlayer(options: VideoPlayerOptions): FakePlayer {
  let snapshot: VideoPlayerSnapshot = {
    status: 'loading',
    time: Math.floor(options.startSec),
    receivedAt: 0,
    rate: 1,
    duration: 0,
    errorCode: null,
  }
  const listeners = new Set<(snapshot: VideoPlayerSnapshot) => void>()
  const player: FakePlayer = {
    options,
    mount: vi.fn(),
    destroy: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    setRate: vi.fn(),
    blur: vi.fn(),
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(patch) {
      snapshot = { ...snapshot, ...patch }
      for (const listener of [...listeners]) listener(snapshot)
    },
  }
  players.push(player)
  return player
}

function timed(text: string, startMs: number): VideoWordTuple[] {
  return text.split(' ').map((word, i) => [word, startMs + i * 400, startMs + i * 400 + 360])
}

// Quatro frases, uma por parágrafo, começando em 4, 10, 20 e 30 s; dois capítulos.
function videoFile(patch: Partial<VideoFile> = {}): VideoFile {
  return {
    version: 1,
    videoId: 'EXAMPLEID01',
    title: 'Le pain du matin, pas à pas',
    channel: 'Atelier Ardoise',
    durationSec: 162,
    language: 'fr',
    embeddable: true,
    dubbed: false,
    chapters: [
      { startSec: 0, title: "Avant l'aube" },
      { startSec: 20, title: 'Le levain' },
    ],
    source: {
      kind: 'author',
      timing: 'block',
      punctuation: 'original',
      punctuationNote: null,
      captionLang: 'fr',
      model: null,
      fetchedAt: 1795800000000,
    },
    words: [
      ...timed('Bonjour à tous.', 4000),
      ...timed('On commence tôt.', 10000),
      ...timed('Voici le levain.', 20000),
      ...timed('Il faut attendre.', 30000),
    ],
    ...patch,
  }
}

function videoBook(patch: Partial<VideoBook> = {}): VideoBook {
  return {
    id: 'book-1',
    format: 'video',
    title: 'Le pain du matin, pas à pas',
    author: 'Atelier Ardoise',
    filePath: 'C:/data/books/book-1.video.json',
    totalPages: 162,
    lastPage: 21,
    addedAt: 1,
    lastOpenedAt: null,
    zoom: 1,
    language: 'fr',
    videoId: 'EXAMPLEID01',
    resumeSec: 21,
    ...patch,
  }
}

let host: HTMLDivElement
let root: Root
// O item como o Library o guarda: cada mudança do leitor volta por `onBookChange`.
let book: VideoBook
let closed: boolean
// O Mincer gravando o som do sistema, como o Library informa ao leitor.
let recording: boolean
// Os cadernos e as notas do app; gravar uma nota a troca na lista.
let notebooks: Notebook[]
let notes: Note[]
const onBack = vi.fn()
const onOpenSettingsSection = vi.fn()
const onOpenSettings = vi.fn()
const onCreateNotebook = vi.fn()
const onCreateNote = vi.fn()
const onSaveNote = vi.fn<(note: Note) => Promise<void>>()
const onBookLanguageChange = vi.fn()
// O que o banco de mentira tem de vocabulário.
let vocabularyRows: VocabularyItem[]
const NO_DISABLED_NOTEBOOKS: ReadonlySet<string> = new Set()

function draw() {
  root.render(
    <VideoReader
      book={book}
      onBack={onBack}
      onBookChange={(updated: Book) => {
        book = updated as VideoBook
        if (!closed) draw()
      }}
      notebooks={notebooks}
      notes={notes}
      noteTypes={[]}
      onCreateNotebook={onCreateNotebook}
      onCreateNote={onCreateNote}
      onSaveNote={onSaveNote}
      onOpenSettings={onOpenSettings}
      onOpenSettingsSection={onOpenSettingsSection}
      mincerRecording={recording}
      disabledNotebookIds={NO_DISABLED_NOTEBOOKS}
      onBookLanguageChange={onBookLanguageChange}
    />,
  )
}

function setRecording(value: boolean) {
  recording = value
  act(() => draw())
}

// Monta o leitor e espera o arquivo da transcrição.
async function open(patch: Partial<VideoBook> = {}) {
  book = videoBook(patch)
  closed = false
  await act(async () => {
    draw()
    await Promise.resolve()
    await Promise.resolve()
  })
}

// Sai do leitor (o "← Library" ou a troca de modo).
function close() {
  closed = true
  act(() => root.render(null))
}

const player = () => players[players.length - 1]
const find = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector)

function emit(patch: Partial<VideoPlayerSnapshot>) {
  act(() => player().emit('time' in patch ? { receivedAt: performance.now(), ...patch } : patch))
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

function click(target: Element) {
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  })
}

// Uma tecla apertada, com o foco em `target` (a página, se nada for dito).
// Devolve o evento, para conferir se o leitor ficou com a tecla.
function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

const pressed = (selector: string) => find(selector)!.getAttribute('aria-pressed')
// Os controles da faixa, na ordem em que aparecem (os itens de menu não têm título).
const stripButtons = () =>
  Array.from(find('[data-video-strip]')!.querySelectorAll<HTMLButtonElement>('button[title]'))
const menu = (name: string) => find(`[data-video-menu="${name}"]`)

const lastSaved = () => mocks.saveBook.mock.calls[mocks.saveBook.mock.calls.length - 1][0] as VideoBook

// As colunas da direita: o botão da barra e o painel (que guarda se está aberto).
const sideButton = (tab: 'chat' | 'notes') => find<HTMLButtonElement>(`[data-video-side="${tab}"]`)!
const panelOpen = (tab: 'chat' | 'notes') => find(`[data-test-panel="${tab}"]`)!.getAttribute('data-open')
const leftColumn = () => find('[data-video-left]')!.getAttribute('data-video-left')
// O aviso do leitor (não a linha de mensagem da faixa).
const toast = () =>
  Array.from(host.querySelectorAll('[role="status"], [role="alert"]')).find(
    (element) => !element.hasAttribute('data-video-message') && !element.hasAttribute('data-video-pane'),
  )?.textContent ?? null
const selectionBar = () => find('[data-video-selection-bar]')
const barButton = (name: 'copy' | 'note' | 'ask') => find<HTMLButtonElement>(`[data-video-selection="${name}"]`)!

function boxAt(top: number, height: number, left = 0, width = 0): DOMRect {
  return { top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) }
}

// Medidas que o happy-dom não tem: a área da transcrição com 250 px de altura a
// partir de `areaTop`, e cada frase com 60 px no topo dado. O resto fica em zero.
function layOut(tops: number[], areaTop = 0) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-video-transcript')) return boxAt(areaTop, 250, 100, 600)
    const sentence = this.getAttribute('data-s')
    return sentence === null ? boxAt(0, 0) : boxAt(tops[Number(sentence)], 60)
  })
}

// A janela com `width` de largura: as três colunas juntas têm essa medida, e a
// do meio fica com o que as outras duas deixam (a da direita com 340 px).
function measureAs(width: number) {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(511)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-video-body')) return width
    const left = Number.parseInt(find('[data-video-left]')?.style.width ?? '0', 10)
    const right = host.querySelector('[data-test-panel][data-open="true"]') ? 340 : 0
    return width - left - right
  })
}

// Seleciona um pedaço do texto de uma frase e solta o mouse sobre ela.
function selectText(sentence: number, start: number, end: number) {
  const span = find(`[data-s="${sentence}"]`)!
  const range = document.createRange()
  range.setStart(span.firstChild!, start)
  range.setEnd(span.firstChild!, end)
  act(() => {
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  advance(0)
}

// Um clique cuja resposta passa por promessas (gravar a nota, registrar a citação).
async function clickAndSettle(target: Element) {
  await act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    for (let i = 0; i < 10; i++) await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] })
  vi.clearAllMocks()
  localStorage.clear()
  // A língua do usuário não é a do vídeo: as ferramentas de língua valem.
  localStorage.setItem('monet:native-language', 'pt')
  recording = false
  notebooks = []
  notes = []
  seen.chat = null
  seen.notes = null
  seen.quoteModal = null
  seen.translate = null
  players = []
  mocks.create.mockImplementation(fakePlayer)
  mocks.readFile.mockImplementation(async () => new TextEncoder().encode(JSON.stringify(videoFile())))
  mocks.saveBook.mockResolvedValue(undefined)
  mocks.saveQuote.mockResolvedValue(undefined)
  mocks.openUrl.mockResolvedValue(undefined)
  // O vocabulário do vídeo começa vazio; o banco guarda o que chega.
  vocabularyRows = []
  mocks.getBookVocabulary.mockImplementation(async () => vocabularyRows)
  mocks.getVocabularyByLanguage.mockImplementation(async () => vocabularyRows)
  mocks.getBooks.mockResolvedValue([])
  mocks.saveVocabularyItem.mockImplementation(async (item: VocabularyItem) => {
    vocabularyRows = [...vocabularyRows.filter((row) => row.id !== item.id), item]
  })
  mocks.deleteVocabularyItem.mockResolvedValue(undefined)
  mocks.setVocabularySent.mockResolvedValue(undefined)
  mocks.setBookLanguage.mockResolvedValue(undefined)
  onSaveNote.mockImplementation(async (saved) => {
    notes = notes.map((note) => (note.id === saved.id ? saved : note))
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  closed = true
  document.getSelection()?.removeAllRanges()
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('VideoReader', () => {
  it('ao abrir: o player parado no lugar do vídeo, a faixa avisando que carrega, e a frase do ponto salvo', async () => {
    await open()
    expect(mocks.readFile).toHaveBeenCalledWith('C:/data/books/book-1.video.json')
    expect(mocks.saveBook).toHaveBeenCalledTimes(1)
    expect(lastSaved().lastOpenedAt).toBe(Date.now())

    expect(find('[data-video-pane]')!.getAttribute('data-player-status')).toBe('loading')
    expect(players).toHaveLength(1)
    expect(player().options).toEqual({ videoId: 'EXAMPLEID01', startSec: 19 })
    expect(player().mount).toHaveBeenCalledWith(find('[data-video-frame]'))
    expect(player().play).not.toHaveBeenCalled()
    // Nunca abaixo do mínimo do YouTube, nem numa coluna sem medida.
    expect(find('[data-video-frame]')!.style.height).toBe('200px')
    expect(find('[data-video-frame]')!.style.width).toBe('356px')

    expect(find('[data-video-message]')!.textContent).toBe('Loading video…')
    expect(find<HTMLButtonElement>('[data-video-play]')!.disabled).toBe(true)
    expect(find('[data-video-clock]')!.textContent).toBe('00:21 / 02:42')
    expect(find('[data-video-divider]')).not.toBeNull()
    expect(find('[data-video-error]')).toBeNull()

    const area = find('[data-video-transcript]')!
    expect(area.getAttribute('data-current-sentence')).toBe('2')
    expect(area.getAttribute('data-follow')).toBe('on')
    expect(find('p[data-current]')!.getAttribute('data-p')).toBe('2')
    expect(find('[data-video-follow]')).toBeNull()
  })

  it('pronto e tocando: o botão toca e pausa, e o relógio anda', async () => {
    await open()
    emit({ status: 'ready' })
    expect(find('[data-video-message]')).toBeNull()
    const play = find<HTMLButtonElement>('[data-video-play]')!
    expect(play.disabled).toBe(false)
    expect(play.getAttribute('aria-label')).toBe('Play')
    expect(play.getAttribute('title')).toBe('Play or pause (Space)')

    click(play)
    expect(player().play).toHaveBeenCalledTimes(1)
    emit({ status: 'playing', time: 19.2 })
    expect(find('[data-video-pane]')!.getAttribute('data-player-status')).toBe('playing')
    expect(play.getAttribute('aria-label')).toBe('Pause')

    advance(1000)
    expect(find('[data-video-clock]')!.textContent).toBe('00:20 / 02:42')
    expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')

    click(play)
    expect(player().pause).toHaveBeenCalledTimes(1)
  })

  it('anúncio e conexão lenta aparecem na linha de mensagem da faixa', async () => {
    await open()
    emit({ status: 'playing', time: 19.2, duration: 162 })
    expect(find('[data-video-message]')).toBeNull()

    emit({ duration: 15 })
    expect(find('[data-video-message]')!.textContent).toBe('Ad playing. The transcript waits for the video.')
    emit({ duration: 162 })
    expect(find('[data-video-message]')).toBeNull()

    emit({ status: 'buffering' })
    advance(1400)
    expect(find('[data-video-message]')).toBeNull()
    advance(200)
    expect(find('[data-video-message]')!.textContent).toBe(
      'Waiting for the video… The connection is slow; the transcript waits with it.',
    )
    emit({ status: 'playing' })
    expect(find('[data-video-message]')).toBeNull()
  })

  it('clique numa frase: o vídeo vai a ela e toca; o tempo do parágrafo faz o mesmo', async () => {
    await open()
    emit({ status: 'playing', time: 5 })

    click(find('[data-s="3"]')!)
    expect(player().seek).not.toHaveBeenCalled()
    advance(250)
    expect(player().seek).toHaveBeenCalledWith(29.85)
    expect(player().play).toHaveBeenCalledTimes(1)
    expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('3')

    const time = find<HTMLButtonElement>('button[data-time="00:10"]')!
    expect(time.getAttribute('title')).toBe('Play from 00:10')
    click(time)
    expect(player().seek).toHaveBeenLastCalledWith(9.85)
    expect(player().play).toHaveBeenCalledTimes(2)
    expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('1')
  })

  it('entrada do Contents: leva o vídeo à frase sem tocar', async () => {
    localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
    await open()
    emit({ status: 'playing', time: 5 })
    emit({ status: 'paused', time: 6 })

    const entry = Array.from(host.querySelectorAll('aside button')).find((b) => b.textContent?.includes('Le levain'))!
    click(entry)
    expect(player().seek).toHaveBeenCalledWith(19.85)
    expect(player().play).not.toHaveBeenCalled()
    expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')
  })

  it('Follow: rolar desliga, o botão religa, e clicar numa frase também', async () => {
    await open()
    emit({ status: 'playing', time: 12 })
    advance(300)
    const area = find('[data-video-transcript]')!

    act(() => {
      area.dispatchEvent(new Event('scroll'))
    })
    expect(area.getAttribute('data-follow')).toBe('off')
    const follow = find<HTMLButtonElement>('[data-video-follow]')!
    expect(follow.textContent).toBe('Follow · 00:12')
    expect(follow.getAttribute('title')).toBe('Follow the video again (F)')
    // O botão fica na área da transcrição, fora do lugar do vídeo e da faixa.
    expect(find('[data-video-pane]')!.contains(follow)).toBe(false)
    expect(find('[data-video-strip]')!.contains(follow)).toBe(false)

    click(follow)
    expect(area.getAttribute('data-follow')).toBe('on')
    expect(find('[data-video-follow]')).toBeNull()

    act(() => {
      area.dispatchEvent(new Event('scroll'))
    })
    expect(area.getAttribute('data-follow')).toBe('off')
    click(find('[data-s="2"]')!)
    advance(250)
    expect(area.getAttribute('data-follow')).toBe('on')
  })

  it('selecionar texto na transcrição desliga o Follow', async () => {
    await open()
    const range = document.createRange()
    range.selectNodeContents(find('[data-s="0"]')!)
    act(() => {
      const selection = document.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
    expect(find('[data-video-transcript]')!.getAttribute('data-follow')).toBe('off')
    document.getSelection()!.removeAllRanges()
  })

  it('vídeo indisponível: a faixa no lugar do vídeo, sem controles; "Try again" monta outro player', async () => {
    await open()
    emit({ status: 'ready' })
    emit({ status: 'unavailable', errorCode: 150 })

    const bar = find('[data-video-error]')!
    expect(bar.getAttribute('data-video-error')).toBe('unavailable')
    expect(bar.getAttribute('data-player-status')).toBe('unavailable')
    // O código do erro do player, para o diagnóstico (o texto não muda com ele).
    expect(bar.getAttribute('data-video-error-code')).toBe('150')
    expect(bar.textContent).toContain("This video can't play here.")
    expect(find('[data-video-frame]')).toBeNull()
    expect(find('[data-video-strip]')).toBeNull()
    expect(find('[data-video-divider]')).toBeNull()
    // A transcrição continua.
    expect(find('[data-s="0"]')!.textContent).toBe('Bonjour à tous.')

    const [openButton, retryButton] = Array.from(bar.querySelectorAll('button'))
    expect(openButton.textContent).toBe('Open on YouTube')
    expect(retryButton.textContent).toBe('Try again')
    click(openButton)
    expect(mocks.openUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=EXAMPLEID01&t=21s')

    click(retryButton)
    expect(players).toHaveLength(2)
    expect(players[0].destroy).toHaveBeenCalledTimes(1)
    expect(find('[data-video-error]')).toBeNull()
    expect(find('[data-video-pane]')!.getAttribute('data-player-status')).toBe('loading')
    expect(player().mount).toHaveBeenCalledWith(find('[data-video-frame]'))
  })

  it('sem internet ao abrir: a faixa de offline, e o quadro não é montado', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await open()
    const bar = find('[data-video-error]')!
    expect(bar.getAttribute('data-video-error')).toBe('offline')
    expect(bar.textContent).toContain("You're offline. The transcript works here; the video needs internet.")
    expect(Array.from(bar.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Try again'])
    expect(players).toHaveLength(0)
    expect(find('[data-s="0"]')).not.toBeNull()
  })

  it('vídeo que não se deixa embutir: a faixa de indisponível, sem montar o quadro', async () => {
    mocks.readFile.mockImplementation(async () =>
      new TextEncoder().encode(JSON.stringify(videoFile({ embeddable: false }))),
    )
    await open()
    expect(find('[data-video-error]')!.getAttribute('data-video-error')).toBe('blocked')
    expect(find('[data-video-error]')!.hasAttribute('data-video-error-code')).toBe(false)
    expect(players).toHaveLength(0)
  })

  it('"Open on YouTube" da barra abre no tempo em que o vídeo está', async () => {
    await open()
    emit({ status: 'playing', time: 83.4 })
    const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Open on YouTube')!
    click(button)
    expect(mocks.openUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=EXAMPLEID01&t=83s')
  })

  it('vídeo novo: "Open on YouTube" sem tempo', async () => {
    await open({ resumeSec: 0, lastPage: 1 })
    const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Open on YouTube')!
    click(button)
    expect(mocks.openUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=EXAMPLEID01')
  })

  it('divisória: as setas guardam a proporção, e o duplo clique volta ao padrão', async () => {
    // Uma coluna com medida, para a divisória ter para onde ir.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(711)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    await open()
    const frame = find('[data-video-frame]')!
    expect(frame.style.height).toBe('299px')
    expect(localStorage.getItem('monet:video-split')).toBeNull()

    const divider = find('[data-video-divider]')!
    expect(divider.getAttribute('role')).toBe('separator')
    expect(divider.getAttribute('title')).toBe('Drag to resize the video · Double-click to reset')
    act(() => {
      divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(frame.style.height).toBe('311px')
    expect(Number(localStorage.getItem('monet:video-split'))).toBeCloseTo(311 / 711, 5)

    act(() => {
      divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
      divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(frame.style.height).toBe('299px')
    expect(localStorage.getItem('monet:video-split')).toBeNull()
  })

  it('a proporção guardada vale ao abrir', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(711)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    localStorage.setItem('monet:video-split', '0.3')
    await open()
    expect(find('[data-video-frame]')!.style.height).toBe('213px')
  })

  it('a posição e o tamanho do texto, gravados em seguida, não se desfazem um ao outro', async () => {
    await open()
    emit({ status: 'playing', time: 30 })
    click(find('[aria-label="Increase text size"]')!)
    // A posição é gravada antes de o tamanho do texto sair da espera.
    emit({ status: 'paused', time: 33.3 })
    expect(lastSaved()).toMatchObject({ resumeSec: 33.3, lastPage: 33, zoom: 1 })
    advance(500)
    expect(lastSaved()).toMatchObject({ resumeSec: 33.3, lastPage: 33, zoom: 1.1 })

    // Ao sair com as duas coisas por gravar, a última gravação leva as duas.
    emit({ status: 'playing', time: 40 })
    advance(2000)
    click(find('[aria-label="Increase text size"]')!)
    const before = mocks.saveBook.mock.calls.length
    close()
    expect(mocks.saveBook.mock.calls.length).toBe(before + 2)
    expect(lastSaved()).toMatchObject({ resumeSec: 42, lastPage: 42, zoom: 1.2 })
    expect(lastSaved().lastOpenedAt).not.toBeNull()
  })

  it('arquivo da transcrição ausente: a tela de erro, sem player', async () => {
    mocks.readFile.mockRejectedValue('missing')
    await open()
    expect(host.textContent).toContain("This video's transcript file is missing.")
    expect(players).toHaveLength(0)
  })

  describe('faixa de controles', () => {
    it('os controles, na ordem, com o título que diz a tecla', async () => {
      await open()
      emit({ status: 'ready' })
      expect(stripButtons().map((button) => button.getAttribute('title'))).toEqual([
        'Previous sentence (←)',
        'Replay this sentence (R)',
        'Play or pause (Space)',
        'Next sentence (→)',
        'Pause at the end of each sentence (P)',
        'Repeat this sentence until you turn it off (Shift+R)',
        'Playback speed',
        'Transcript and video options',
      ])
      expect(stripButtons().every((button) => !button.disabled)).toBe(true)
      expect(find('[data-video-pause-at-end]')!.textContent).toBe('Pause at end')
      expect(find('[data-video-loop]')!.textContent).toBe('Loop')
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      expect(pressed('[data-video-loop]')).toBe('false')
      const speed = find('[data-video-speed]')!
      expect(speed.textContent).toBe('1×')
      expect(speed.getAttribute('data-rate')).toBe('1')
      // Tudo na faixa, nada no lugar do vídeo.
      expect(find('[data-video-pane]')!.querySelectorAll('button')).toHaveLength(0)
    })

    it('com o player carregando, só o "⋯" responde', async () => {
      await open()
      expect(stripButtons().map((button) => button.disabled)).toEqual([true, true, true, true, true, true, true, false])
    })

    it('frase anterior, seguinte e repetir levam o vídeo ao começo da frase', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      click(find('[data-video-next]')!)
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')
      click(find('[data-video-prev]')!)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      click(find('[data-video-replay]')!)
      expect(player().seek).toHaveBeenCalledTimes(3)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('1')
    })

    it('antes da primeira frase não há frase para repetir', async () => {
      await open({ resumeSec: 0, lastPage: 1 })
      emit({ status: 'ready' })
      expect(find<HTMLButtonElement>('[data-video-replay]')!.disabled).toBe(true)
      expect(find<HTMLButtonElement>('[data-video-next]')!.disabled).toBe(false)
    })

    it('Pause at end e Loop: um de cada vez, e o vídeo para no fim da frase', async () => {
      await open()
      emit({ status: 'playing', time: 10.5 })
      click(find('[data-video-pause-at-end]')!)
      expect(pressed('[data-video-pause-at-end]')).toBe('true')
      click(find('[data-video-loop]')!)
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      expect(pressed('[data-video-loop]')).toBe('true')
      click(find('[data-video-pause-at-end]')!)
      expect(pressed('[data-video-pause-at-end]')).toBe('true')
      expect(pressed('[data-video-loop]')).toBe('false')

      // A frase 1 vai até 11,16 s, e a legenda do autor (tempo por bloco) ganha
      // 0,25 s: de 10,5 s até lá, menos a folga, são 0,89 s.
      advance(880)
      expect(player().pause).not.toHaveBeenCalled()
      advance(20)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('no silêncio do Loop o botão continua mostrando a pausa', async () => {
      await open()
      emit({ status: 'playing', time: 10.5 })
      click(find('[data-video-loop]')!)
      advance(900)
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 11.39 })
      expect(find('[data-video-play]')!.getAttribute('aria-label')).toBe('Pause')
      advance(700)
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('menu de velocidade: as quatro opções, a atual marcada, e a escolha vai ao player', async () => {
      await open()
      emit({ status: 'ready' })
      expect(menu('speed')).toBeNull()
      click(find('[data-video-speed]')!)
      const options = Array.from(menu('speed')!.querySelectorAll<HTMLButtonElement>('[data-video-rate]'))
      expect(options.map((option) => option.textContent)).toEqual(['0.5×', '0.75×', '1×', '1.25×'])
      expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false'])
      expect(menu('speed')!.textContent).toContain('YouTube offers 0.25× to 2× in steps of 0.25.')
      expect(find('[data-video-speed]')!.getAttribute('aria-expanded')).toBe('true')
      // O menu fica na faixa, fora do lugar do vídeo.
      expect(find('[data-video-pane]')!.contains(menu('speed'))).toBe(false)

      click(options[1])
      expect(player().setRate).toHaveBeenCalledWith(0.75)
      expect(menu('speed')).toBeNull()
      // O que o botão mostra é o que o player informa.
      expect(find('[data-video-speed]')!.textContent).toBe('1×')
      emit({ rate: 0.75 })
      expect(find('[data-video-speed]')!.textContent).toBe('0.75×')
      expect(find('[data-video-speed]')!.getAttribute('data-rate')).toBe('0.75')

      click(find('[data-video-speed]')!)
      expect(find('[data-video-rate="0.75"]')!.getAttribute('aria-checked')).toBe('true')
      click(find('[data-video-speed]')!)
      expect(menu('speed')).toBeNull()
    })

    it('menu "⋯": origem da transcrição, aviso de dados, YouTube no tempo atual e tamanho do vídeo', async () => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(711)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
      localStorage.setItem('monet:video-split', '0.3')
      await open()
      emit({ status: 'playing', time: 83.4 })
      click(find('[data-video-more]')!)

      const fetched = new Date(1795800000000).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
      expect(find('[data-video-menu-source]')!.textContent).toBe(
        `Transcript from the video's captions, written by its author. Fetched ${fetched}.`,
      )
      expect(menu('more')!.textContent).toContain('Watching here sends basic data to YouTube.')
      const items = () =>
        Array.from(menu('more')!.querySelectorAll('[data-video-menu-item]')).map((item) => item.textContent)
      expect(items()).toEqual(['Open on YouTube at 01:23', 'Reset video size', 'Keyboard shortcuts'])
      // O tempo do item acompanha o vídeo.
      advance(2000)
      expect(items()[0]).toBe('Open on YouTube at 01:25')

      click(find('[data-video-menu-item="youtube"]')!)
      expect(mocks.openUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=EXAMPLEID01&t=85s')
      expect(menu('more')).toBeNull()

      expect(find('[data-video-frame]')!.style.height).toBe('213px')
      click(find('[data-video-more]')!)
      click(find('[data-video-menu-item="reset"]')!)
      expect(find('[data-video-frame]')!.style.height).toBe('299px')
      expect(localStorage.getItem('monet:video-split')).toBeNull()
      expect(menu('more')).toBeNull()
    })

    it('"Keyboard shortcuts" troca o conteúdo do mesmo menu pela lista de atalhos', async () => {
      await open()
      emit({ status: 'ready' })
      click(find('[data-video-more]')!)
      click(find('[data-video-menu-item="keys"]')!)
      expect(menu('more')).toBeNull()
      const labels = Array.from(menu('keys')!.querySelectorAll('dd')).map((label) => label.textContent)
      expect(labels).toEqual([
        'Play or pause',
        'Previous or next sentence',
        'Replay this sentence',
        'Loop this sentence',
        'Pause at the end of each sentence',
        'Follow the video again',
        'Slower or faster',
        'Reveal the sentence that is playing (with Hide text)',
        'Translate the selection, or the sentence that is playing',
        'Add the selection to vocabulary',
        'Listen to the selection, or replay the sentence once',
        'Close the menu, or clear the selection',
      ])
      expect(Array.from(menu('keys')!.querySelectorAll('dt')).map((keys) => keys.textContent)).toEqual([
        'Space',
        '',
        'R',
        'ShiftR',
        'P',
        'F',
        '<>',
        'S',
        'T',
        'V',
        'L',
        'Esc',
      ])
      expect(find('[data-video-more]')!.getAttribute('aria-expanded')).toBe('true')

      click(find('[data-video-menu-item="back"]')!)
      expect(menu('keys')).toBeNull()
      expect(menu('more')).not.toBeNull()
      // O botão fecha o menu, esteja ele em qual conteúdo estiver.
      click(find('[data-video-menu-item="keys"]')!)
      click(find('[data-video-more]')!)
      expect(menu('keys')).toBeNull()
      expect(menu('more')).toBeNull()
    })

    it('o menu fecha com Esc, com um clique fora e com um clique no player', async () => {
      await open()
      emit({ status: 'ready' })
      click(find('[data-video-more]')!)
      press('Escape')
      expect(menu('more')).toBeNull()

      click(find('[data-video-speed]')!)
      act(() => {
        find('[data-s="0"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      expect(menu('speed')).toBeNull()

      // O clique dentro do menu não o fecha.
      click(find('[data-video-more]')!)
      act(() => {
        menu('more')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      expect(menu('more')).not.toBeNull()
      // O clique no player não chega à página: a janela perde o foco.
      act(() => {
        window.dispatchEvent(new Event('blur'))
      })
      expect(menu('more')).toBeNull()
    })

    it('um menu aberto não volta com o player depois de um erro', async () => {
      await open()
      emit({ status: 'ready' })
      click(find('[data-video-more]')!)
      emit({ status: 'unavailable', errorCode: 150 })
      click(Array.from(find('[data-video-error]')!.querySelectorAll('button')).find((b) => b.textContent === 'Try again')!)
      expect(find('[data-video-strip]')).not.toBeNull()
      expect(menu('more')).toBeNull()
    })

    it('coluna estreita: Pause at end e Loop só com o ícone, e o relógio só com a posição', async () => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(511)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(572)
      await open()
      emit({ status: 'ready' })
      const pauseAtEnd = find('[data-video-pause-at-end]')!
      expect(pauseAtEnd.textContent).toBe('')
      expect(pauseAtEnd.getAttribute('aria-label')).toBe('Pause at end')
      expect(pauseAtEnd.getAttribute('title')).toBe('Pause at the end of each sentence (P)')
      expect(find('[data-video-loop]')!.textContent).toBe('')
      expect(find('[data-video-loop]')!.getAttribute('aria-label')).toBe('Loop')
      expect(find('[data-video-clock]')!.textContent).toBe('00:21')
    })

    it('a 600 px a faixa já é a inteira', async () => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(511)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
      await open()
      expect(find('[data-video-pause-at-end]')!.textContent).toBe('Pause at end')
      expect(find('[data-video-clock]')!.textContent).toBe('00:21 / 02:42')
    })

    it('num anúncio, os controles de estudo ficam desligados; tocar e pausar, não', async () => {
      await open()
      emit({ status: 'playing', time: 19.2, duration: 162 })
      emit({ duration: 15 })
      expect(stripButtons().map((button) => button.disabled)).toEqual([true, true, false, true, true, true, true, false])
    })
  })

  describe('teclado', () => {
    it('Espaço toca e pausa, e não repete com a tecla segurada', async () => {
      await open()
      emit({ status: 'ready' })
      const first = press(' ')
      expect(first.defaultPrevented).toBe(true)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 19.2 })

      const held = press(' ', { repeat: true })
      expect(held.defaultPrevented).toBe(true)
      expect(player().pause).not.toHaveBeenCalled()
      press(' ')
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('as setas vão de frase em frase, com ou sem Shift', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      expect(press('ArrowRight').defaultPrevented).toBe(true)
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      press('ArrowRight', { shiftKey: true })
      expect(player().seek).toHaveBeenLastCalledWith(29.85)
      press('ArrowLeft')
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      press('ArrowLeft', { shiftKey: true })
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(player().seek).toHaveBeenCalledTimes(4)
    })

    it('R repete a frase; Shift+R liga e desliga o Loop; P, o Pause at end', async () => {
      await open()
      emit({ status: 'playing', time: 14 })
      press('r')
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(pressed('[data-video-loop]')).toBe('false')

      press('R', { shiftKey: true })
      expect(pressed('[data-video-loop]')).toBe('true')
      expect(player().seek).toHaveBeenCalledTimes(1)
      press('p')
      expect(pressed('[data-video-pause-at-end]')).toBe('true')
      expect(pressed('[data-video-loop]')).toBe('false')
      press('P')
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      // A tecla segurada não fica ligando e desligando.
      press('p', { repeat: true })
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      press('R', { shiftKey: true })
      press('R', { shiftKey: true })
      expect(pressed('[data-video-loop]')).toBe('false')
    })

    it('F volta a acompanhar o vídeo', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      advance(300)
      const area = find('[data-video-transcript]')!
      act(() => {
        area.dispatchEvent(new Event('scroll'))
      })
      expect(area.getAttribute('data-follow')).toBe('off')
      press('f')
      expect(area.getAttribute('data-follow')).toBe('on')
      expect(find('[data-video-follow]')).toBeNull()
    })

    it('< e > mudam a velocidade um degrau, a partir da que o player informa', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      press('<', { shiftKey: true })
      expect(player().setRate).toHaveBeenLastCalledWith(0.75)
      emit({ rate: 0.75 })
      press('<', { shiftKey: true })
      expect(player().setRate).toHaveBeenLastCalledWith(0.5)
      emit({ rate: 0.5 })
      press('>', { shiftKey: true })
      expect(player().setRate).toHaveBeenLastCalledWith(0.75)
      // Na ponta não há degrau: nada é pedido ao player.
      emit({ rate: 1.25 })
      press('>', { shiftKey: true })
      expect(player().setRate).toHaveBeenCalledTimes(3)
    })

    it('Esc fecha o menu aberto; sem menu, limpa a seleção', async () => {
      await open()
      emit({ status: 'ready' })
      const range = document.createRange()
      range.selectNodeContents(find('[data-s="0"]')!)
      act(() => {
        document.getSelection()!.addRange(range)
      })
      click(find('[data-video-speed]')!)

      press('Escape')
      expect(menu('speed')).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(false)
      press('Escape')
      expect(document.getSelection()!.isCollapsed).toBe(true)
    })

    it('com o foco num campo de texto, as teclas são do campo', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      const fields = document.createElement('div')
      fields.innerHTML = '<input /><textarea></textarea><div contenteditable="true"></div><select></select>'
      host.appendChild(fields)

      for (const field of Array.from(fields.children)) {
        expect(press(' ', {}, field).defaultPrevented).toBe(false)
        expect(press('ArrowRight', {}, field).defaultPrevented).toBe(false)
        for (const key of ['r', 'p', 'f', '<', '>', 'Escape']) press(key, {}, field)
        press('R', { shiftKey: true }, field)
      }
      expect(player().pause).not.toHaveBeenCalled()
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().setRate).not.toHaveBeenCalled()
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      expect(pressed('[data-video-loop]')).toBe('false')
    })

    it('com Ctrl, Alt ou Meta a tecla é dos atalhos do app', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      for (const modifier of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
        expect(press(' ', modifier).defaultPrevented).toBe(false)
        expect(press('ArrowLeft', modifier).defaultPrevented).toBe(false)
        for (const key of ['p', 'r', 'f', '1', 'n']) expect(press(key, modifier).defaultPrevented).toBe(false)
      }
      expect(player().pause).not.toHaveBeenCalled()
      expect(player().seek).not.toHaveBeenCalled()
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
    })

    it('teclas que não são do leitor passam sem ser tocadas', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      for (const key of ['?', 'a', 'Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'PageDown', '1']) {
        expect(press(key).defaultPrevented).toBe(false)
      }
      expect(player().pause).not.toHaveBeenCalled()
      expect(player().seek).not.toHaveBeenCalled()
    })

    it('com um modal aberto, o vídeo não toca pelo teclado', async () => {
      await open()
      emit({ status: 'ready' })
      const modal = document.createElement('div')
      modal.setAttribute('aria-modal', 'true')
      document.body.appendChild(modal)
      expect(press(' ').defaultPrevented).toBe(false)
      press('ArrowRight')
      expect(player().play).not.toHaveBeenCalled()
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')
      modal.remove()
    })

    it('num anúncio, só o Espaço e o Esc valem', async () => {
      await open()
      emit({ status: 'playing', time: 19.2, duration: 162 })
      emit({ duration: 15 })
      advance(300)
      const area = find('[data-video-transcript]')!
      act(() => {
        area.dispatchEvent(new Event('scroll'))
      })
      click(find('[data-video-more]')!)

      for (const key of ['ArrowLeft', 'ArrowRight', 'r', 'p', 'f', '<', '>']) press(key)
      press('R', { shiftKey: true })
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().setRate).not.toHaveBeenCalled()
      expect(pressed('[data-video-pause-at-end]')).toBe('false')
      expect(pressed('[data-video-loop]')).toBe('false')
      expect(area.getAttribute('data-follow')).toBe('off')

      press('Escape')
      expect(menu('more')).toBeNull()
      press(' ')
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('sem player (vídeo indisponível), o Espaço não é do leitor', async () => {
      await open()
      emit({ status: 'unavailable', errorCode: 150 })
      expect(press(' ').defaultPrevented).toBe(false)
      expect(press('ArrowRight').defaultPrevented).toBe(false)
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')
    })

    it('na tela de arquivo ausente, o Espaço é do botão que tem o foco', async () => {
      mocks.readFile.mockRejectedValue('missing')
      await open()
      expect(press(' ').defaultPrevented).toBe(false)
    })

    it('ao sair do leitor, as teclas deixam de ser ouvidas', async () => {
      await open()
      emit({ status: 'ready' })
      close()
      expect(press(' ').defaultPrevented).toBe(false)
      expect(player().play).not.toHaveBeenCalled()
    })
  })

  describe('Mincer gravando o som do sistema', () => {
    const WARNING = "Mincer is recording system audio. The video's sound would end up in the recording."
    const message = () => find('[data-video-message]')

    it('o play do app não toca: a faixa pergunta, e "Play anyway" toca', async () => {
      recording = true
      await open()
      emit({ status: 'ready' })
      expect(message()).toBeNull()

      click(find('[data-video-play]')!)
      expect(player().play).not.toHaveBeenCalled()
      expect(message()!.getAttribute('data-kind')).toBe('recording-ask')
      expect(message()!.querySelector('span:not([aria-hidden])')!.textContent).toBe(WARNING)
      expect(Array.from(message()!.querySelectorAll('button')).map((button) => button.textContent)).toEqual([
        'Play anyway',
        'Cancel',
      ])

      click(find('[data-video-play-anyway]')!)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(message()).toBeNull()
      // Vale até a gravação terminar: tocando, nenhum aviso.
      emit({ status: 'playing', time: 19.2 })
      expect(message()).toBeNull()
    })

    it('"Cancel" fecha a pergunta sem tocar; o Espaço e o clique numa frase também perguntam', async () => {
      recording = true
      await open()
      emit({ status: 'ready' })
      press(' ')
      expect(message()!.getAttribute('data-kind')).toBe('recording-ask')
      click(find('[data-video-cancel-play]')!)
      expect(message()).toBeNull()
      expect(player().play).not.toHaveBeenCalled()

      click(find('[data-s="3"]')!)
      advance(250)
      expect(message()!.getAttribute('data-kind')).toBe('recording-ask')
      expect(player().play).not.toHaveBeenCalled()
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('3')
    })

    it('o vídeo tocando pelo botão do próprio YouTube: o aviso, sem botões e sem pausar', async () => {
      recording = true
      await open()
      emit({ status: 'playing', time: 19.2 })
      expect(message()!.getAttribute('data-kind')).toBe('recording')
      expect(message()!.querySelector('span:not([aria-hidden])')!.textContent).toBe(WARNING)
      expect(message()!.querySelectorAll('button')).toHaveLength(0)
      expect(player().pause).not.toHaveBeenCalled()

      // A gravação termina: o aviso some.
      setRecording(false)
      expect(message()).toBeNull()
    })

    it('a gravação começa com o vídeo tocando: o aviso aparece', async () => {
      await open()
      emit({ status: 'playing', time: 19.2 })
      expect(message()).toBeNull()
      setRecording(true)
      expect(message()!.getAttribute('data-kind')).toBe('recording')
      expect(player().pause).not.toHaveBeenCalled()
    })
  })

  describe('frase anterior, seguinte e repetir', () => {
    // Rolar a transcrição desliga o Follow.
    function scrollAway() {
      const area = find('[data-video-transcript]')!
      act(() => {
        area.dispatchEvent(new Event('scroll'))
      })
      expect(area.getAttribute('data-follow')).toBe('off')
    }
    const following = () => find('[data-video-transcript]')!.getAttribute('data-follow')

    it('os três botões religam o Follow, como o clique numa frase', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      advance(300)
      for (const selector of ['[data-video-next]', '[data-video-prev]', '[data-video-replay]']) {
        scrollAway()
        click(find(selector)!)
        expect(following()).toBe('on')
        expect(find('[data-video-follow]')).toBeNull()
      }
      expect(player().seek).toHaveBeenCalledTimes(3)
    })

    it('as setas e a tecla R também religam', async () => {
      await open()
      emit({ status: 'playing', time: 12 })
      advance(300)
      for (const key of ['ArrowRight', 'ArrowLeft', 'r']) {
        scrollAway()
        press(key)
        expect(following()).toBe('on')
      }
      // Shift+R liga o Loop, não vai a frase nenhuma: o Follow fica como estava.
      scrollAway()
      press('R', { shiftKey: true })
      expect(following()).toBe('off')
    })

    it('repetir com o vídeo parado toca a frase uma vez e para no fim dela', async () => {
      await open()
      emit({ status: 'playing', time: 10.4 })
      emit({ status: 'paused', time: 10.6 })
      click(find('[data-video-replay]')!)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.85 })
      // A frase 1 acaba em 11,16 s (mais a margem do tempo por bloco).
      advance(1400)
      expect(player().pause).not.toHaveBeenCalled()
      advance(600)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('1')

      // A tecla R faz o mesmo.
      emit({ status: 'paused', time: 11.4 })
      press('r')
      expect(player().play).toHaveBeenCalledTimes(2)
      emit({ status: 'playing', time: 9.85 })
      advance(2000)
      expect(player().pause).toHaveBeenCalledTimes(2)
    })

    it('repetir com o vídeo tocando recomeça a frase e segue tocando', async () => {
      await open()
      emit({ status: 'playing', time: 10.4 })
      click(find('[data-video-replay]')!)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      emit({ status: 'playing', time: 9.85 })
      advance(5000)
      expect(player().pause).not.toHaveBeenCalled()
    })
  })

  describe('Chat e Notes', () => {
    it('os dois botões abrem, trocam e fecham a coluna da direita; os painéis ficam sempre montados', async () => {
      await open()
      expect(sideButton('chat').getAttribute('aria-pressed')).toBe('false')
      expect(sideButton('notes').getAttribute('aria-pressed')).toBe('false')
      expect(panelOpen('chat')).toBe('false')
      expect(panelOpen('notes')).toBe('false')

      click(sideButton('chat'))
      expect(sideButton('chat').getAttribute('aria-pressed')).toBe('true')
      expect(panelOpen('chat')).toBe('true')
      expect(panelOpen('notes')).toBe('false')
      expect(localStorage.getItem('monet:reader-chat-open')).toBe('1')
      expect(localStorage.getItem('monet:reader-side-tab')).toBe('chat')

      click(sideButton('notes'))
      expect(sideButton('chat').getAttribute('aria-pressed')).toBe('false')
      expect(sideButton('notes').getAttribute('aria-pressed')).toBe('true')
      expect(panelOpen('chat')).toBe('false')
      expect(panelOpen('notes')).toBe('true')
      expect(localStorage.getItem('monet:reader-side-tab')).toBe('notes')

      // A aba que já está aberta fecha a coluna; o "X" do painel também.
      click(sideButton('notes'))
      expect(panelOpen('notes')).toBe('false')
      expect(localStorage.getItem('monet:reader-chat-open')).toBe('0')
      click(sideButton('chat'))
      act(() => seen.chat!.onClose())
      expect(panelOpen('chat')).toBe('false')
    })

    it('a coluna e a aba guardadas pelos outros leitores valem ao abrir', async () => {
      localStorage.setItem('monet:reader-chat-open', '1')
      localStorage.setItem('monet:reader-side-tab', 'notes')
      await open()
      expect(panelOpen('notes')).toBe('true')
      expect(panelOpen('chat')).toBe('false')
      expect(sideButton('notes').getAttribute('aria-pressed')).toBe('true')
    })

    it('o chat e as notas recebem o vídeo como fonte, sem grifos, e o professor de língua', async () => {
      await open()
      expect(seen.chat).toMatchObject({
        book: { id: 'book-1' },
        sourceNoun: 'video',
        contextLabels: { source: 'Video', text: 'Transcript on screen' },
        highlights: [],
        pageNum: 21,
        totalPages: 162,
        pendingQuote: null,
      })
      expect(seen.chat!.teacher).toMatchObject({ available: true, on: false, chipLabel: 'French teacher' })
      expect(seen.notes).toMatchObject({ book: { id: 'book-1' }, sourceNoun: 'video', viewRequest: null })
      expect(seen.notes!.onAskFeedback).toBeTypeOf('function')
    })

    it('vídeo na língua do usuário: o chat fica sem o professor, e as notas sem o pedido de comentário', async () => {
      localStorage.setItem('monet:native-language', 'fr')
      await open()
      expect(seen.chat!.teacher).toMatchObject({ available: false })
      expect(seen.notes!.onAskFeedback).toBeUndefined()
    })

    it('"Ask for feedback" das notas: o chat abre com o professor ligado e o reconto para enviar', async () => {
      await open()
      act(() => seen.notes!.onAskFeedback!('Le pain attend.'))
      expect(panelOpen('chat')).toBe('true')
      expect(seen.chat!.teacher).toMatchObject({ on: true })
      expect(seen.chat!.pendingSend!.text).toContain('Le pain attend.')
      act(() => seen.chat!.onPendingSendConsumed!())
      expect(seen.chat!.pendingSend).toBeNull()
    })

    it('o chat vê o trecho da transcrição que está na tela, medido depois de a rolagem parar', async () => {
      // A frase 0 cruza o topo da área, e a 3 fica abaixo dela.
      layOut([-50, 40, 130, 300])
      await open()
      advance(300)
      expect(find('[data-video-transcript]')!.getAttribute('data-passage')).toBe('0-2')
      expect(seen.chat).toMatchObject({
        contextChipLabel: '00:04–00:21',
        positionLabel: '00:04–00:21 of 02:42',
      })
      expect(await seen.chat!.getPageText(1)).toBe('Bonjour à tous. On commence tôt. Voici le levain.')

      // O texto rola: as frases 2 e 3 na tela.
      layOut([-200, -110, -20, 150])
      act(() => {
        find('[data-video-transcript]')!.dispatchEvent(new Event('scroll'))
      })
      advance(299)
      expect(seen.chat!.contextChipLabel).toBe('00:04–00:21')
      advance(1)
      expect(find('[data-video-transcript]')!.getAttribute('data-passage')).toBe('2-3')
      expect(seen.chat).toMatchObject({
        contextChipLabel: '00:20–00:31',
        positionLabel: '00:20–00:31 of 02:42',
      })
      // O que veio antes entra enquanto cabe no orçamento do trecho.
      expect(await seen.chat!.getPageText(1)).toBe(
        'Bonjour à tous. On commence tôt. Voici le levain. Il faut attendre.',
      )
    })

    it('sem nenhuma frase à vista (só o cabeçalho da folha), vale a mais próxima', async () => {
      layOut([300, 400, 500, 600])
      await open()
      advance(300)
      expect(seen.chat!.contextChipLabel).toBe('00:04–00:05')
      expect(await seen.chat!.getPageText(1)).toBe('Bonjour à tous.')

      // Depois do fim do texto, a última.
      layOut([-900, -800, -700, -600])
      act(() => {
        find('[data-video-transcript]')!.dispatchEvent(new Event('scroll'))
      })
      advance(300)
      expect(seen.chat!.contextChipLabel).toBe('00:30–00:31')
    })

    it('antes de a tela ser medida, o chat sabe só a posição do vídeo', async () => {
      await open()
      advance(300)
      expect(find('[data-video-transcript]')!.hasAttribute('data-passage')).toBe(false)
      expect(seen.chat).toMatchObject({ contextChipLabel: '00:21', positionLabel: '00:21 of 02:42' })
      expect(await seen.chat!.getPageText(1)).toBeNull()
    })
  })

  describe('largura das colunas', () => {
    it('janela de 960: abrir o Chat recolhe a coluna da esquerda, e abrir a da esquerda fecha o Chat', async () => {
      localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
      measureAs(960)
      await open()
      expect(leftColumn()).toBe('open')

      click(sideButton('chat'))
      expect(leftColumn()).toBe('collapsed')
      expect(panelOpen('chat')).toBe('true')
      expect(toast()).toBeNull()

      click(find('[aria-label="Expand panel"]')!)
      expect(leftColumn()).toBe('open')
      expect(panelOpen('chat')).toBe('false')
      expect(toast()).toBe('Chat closed to keep room for the video')
    })

    it('com as Notes abertas, o aviso fala delas', async () => {
      measureAs(960)
      await open()
      click(sideButton('notes'))
      click(find('[aria-label="Show contents"]')!)
      expect(leftColumn()).toBe('open')
      expect(panelOpen('notes')).toBe('false')
      expect(toast()).toBe('Notes closed to keep room for the video')
    })

    it('as duas guardadas como abertas numa janela estreita: ao abrir, a da esquerda recolhe', async () => {
      localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
      localStorage.setItem('monet:reader-chat-open', '1')
      measureAs(960)
      await open()
      expect(leftColumn()).toBe('collapsed')
      expect(panelOpen('chat')).toBe('true')
      expect(toast()).toBeNull()
    })

    it('janela de 1280: as duas colunas ficam abertas', async () => {
      localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
      measureAs(1280)
      await open()
      click(sideButton('chat'))
      expect(leftColumn()).toBe('open')
      expect(panelOpen('chat')).toBe('true')
      click(find('[aria-label="Collapse panel"]')!)
      click(find('[aria-label="Expand panel"]')!)
      expect(panelOpen('chat')).toBe('true')
      expect(toast()).toBeNull()
    })
  })

  describe('seleção', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()

    beforeEach(() => {
      writeText.mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    })

    it('ao soltar o mouse com texto selecionado: a linha de língua em cima, e Copy, Add to note e Ask AI, sem cores', async () => {
      await open()
      expect(selectionBar()).toBeNull()
      selectText(1, 3, 11)
      const bar = selectionBar()!
      expect(Array.from(bar.querySelectorAll('button')).map((button) => button.textContent)).toEqual([
        'Translate',
        'Listen',
        'Add to vocabulary',
        'Copy',
        'Add to note',
        'Ask AI',
      ])
      expect(bar.children).toHaveLength(2)
      expect(barButton('note').getAttribute('title')).toBe('Add to a note…')
      // Dentro da área da transcrição: nunca sobre o vídeo nem sobre a faixa.
      expect(find('[data-video-transcript]')!.contains(bar)).toBe(true)
      expect(find('[data-video-pane]')!.contains(bar)).toBe(false)
      expect(find('[data-video-strip]')!.contains(bar)).toBe(false)
      // Selecionar não leva o vídeo a lugar nenhum.
      advance(1000)
      expect(player().seek).not.toHaveBeenCalled()
    })

    it('vídeo na língua do usuário: a barra só com Copy, Add to note e Ask AI', async () => {
      localStorage.setItem('monet:native-language', 'fr')
      await open()
      selectText(1, 3, 11)
      const bar = selectionBar()!
      expect(Array.from(bar.querySelectorAll('button')).map((button) => button.textContent)).toEqual([
        'Copy',
        'Add to note',
        'Ask AI',
      ])
      // O contêiner da linha não gera caixa: a barra é a de sempre.
      expect(bar.querySelectorAll('button')).toHaveLength(3)
    })

    it('o clique na barra não desfaz a seleção do texto', async () => {
      await open()
      selectText(1, 3, 11)
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => {
        barButton('ask').dispatchEvent(down)
      })
      expect(down.defaultPrevented).toBe(true)
      expect(selectionBar()).not.toBeNull()
    })

    it('Esc, um clique fora e a seleção desfeita tiram a barra', async () => {
      await open()
      emit({ status: 'ready' })
      selectText(1, 3, 11)
      press('Escape')
      expect(selectionBar()).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(true)

      selectText(2, 0, 5)
      expect(selectionBar()).not.toBeNull()
      act(() => {
        find('[data-video-clock]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      expect(selectionBar()).toBeNull()

      selectText(2, 0, 5)
      act(() => {
        document.getSelection()!.removeAllRanges()
        document.dispatchEvent(new Event('selectionchange'))
      })
      expect(selectionBar()).toBeNull()
    })

    it('seleção fora das frases (o título da folha) não abre a barra', async () => {
      await open()
      const title = find('h1')!
      const range = document.createRange()
      range.selectNodeContents(title)
      act(() => {
        document.getSelection()!.addRange(range)
        title.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      advance(0)
      expect(selectionBar()).toBeNull()
    })

    it('a barra fica acima da seleção, ou abaixo quando em cima seria fora da área', async () => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(250)
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30)
      // A área começa a 400 px do topo da janela e a 100 px da esquerda. As
      // frases ficam dentro dela: o Follow não rola nada.
      layOut([460, 460, 460, 460], 400)
      const selected = vi.spyOn(Object.getPrototypeOf(document.createRange()), 'getBoundingClientRect')
      await open()

      // No meio da área: cabe em cima (200 − 30 − 8).
      selected.mockReturnValue(boxAt(600, 20, 150, 80))
      selectText(1, 3, 11)
      expect(selectionBar()!.style.top).toBe('162px')
      expect(selectionBar()!.style.left).toBe('50px')

      // Na primeira linha da área: em cima seria sobre a faixa de controles.
      selected.mockReturnValue(boxAt(405, 20, 150, 80))
      selectText(1, 3, 11)
      expect(selectionBar()!.style.top).toBe('33px')
    })

    it('Copy leva o texto e fecha a barra', async () => {
      await open()
      selectText(1, 3, 11)
      await clickAndSettle(barButton('copy'))
      expect(writeText).toHaveBeenCalledWith('commence')
      expect(selectionBar()).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(true)
    })

    it('Add to note sem nota vinculada: o modal recebe a citação com o tempo da frase', async () => {
      await open()
      selectText(1, 3, 11)
      click(barButton('note'))
      expect(find('[data-test-quote-modal]')).not.toBeNull()
      expect(seen.quoteModal).toMatchObject({
        quoteText: 'commence',
        page: 10,
        positionLabel: '00:10',
        bookTitle: 'Le pain du matin, pas à pas',
        bookId: 'book-1',
        sourceNoun: 'video',
      })
      expect(selectionBar()).toBeNull()
    })

    it('Add to note com nota vinculada: a citação vai direto para ela, com o tempo', async () => {
      notebooks = [{ id: 'nb-1', name: 'Study' } as unknown as Notebook]
      notes = [
        { id: 'note-1', notebookId: 'nb-1', title: 'Video notes', content: '', tags: [], updatedAt: 1 } as unknown as Note,
      ]
      setReaderNoteLink('book-1', 'nb-1', 'note-1')
      await open()
      // Da frase 1 à 2: o tempo é o do começo da primeira.
      const range = document.createRange()
      range.setStart(find('[data-s="1"]')!.firstChild!, 12)
      range.setEnd(find('[data-s="2"]')!.firstChild!, 5)
      act(() => {
        document.getSelection()!.addRange(range)
        find('[data-s="2"]')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      advance(0)
      expect(barButton('note').getAttribute('title')).toBe('Add to "Study · Video notes"')

      await clickAndSettle(barButton('note'))
      expect(onSaveNote).toHaveBeenCalledTimes(1)
      expect(onSaveNote.mock.calls[0][0]).toMatchObject({
        id: 'note-1',
        content: '> tôt. Voici\n\n— *Le pain du matin, pas à pas*, 00:10',
      })
      expect(mocks.saveQuote).toHaveBeenCalledWith(
        expect.objectContaining({ bookId: 'book-1', page: 10, text: 'tôt. Voici', targetNoteId: 'note-1' }),
      )
      expect(toast()).toContain('Added to Study · Video notes')
      expect(find('[data-test-quote-modal]')).toBeNull()
      expect(selectionBar()).toBeNull()
    })

    it('Ask AI abre o chat com o trecho e o tempo dele', async () => {
      await open()
      selectText(2, 0, 5)
      click(barButton('ask'))
      expect(panelOpen('chat')).toBe('true')
      expect(seen.chat!.pendingQuote).toEqual({ text: 'Voici', page: 20, positionLabel: '00:20' })
      expect(selectionBar()).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(true)

      act(() => seen.chat!.onPendingQuoteConsumed())
      expect(seen.chat!.pendingQuote).toBeNull()
    })

    it('"Open" de uma citação gravada mostra as Notes', async () => {
      await open()
      act(() => seen.chat!.onOpenNote('nb-1', 'note-1'))
      expect(panelOpen('notes')).toBe('true')
      expect(seen.notes!.linkVersion).toBe(1)
    })
  })

  describe('ferramentas de língua', () => {
    const PAUSED = 'Paused for the translation. Space resumes from the start of the sentence.'
    const languageButton = (label: string) =>
      Array.from(selectionBar()!.querySelectorAll('button')).find((button) => button.textContent === label)!

    // Um item guardado neste vídeo, na frase 2 ("Voici le levain."), palavra 8.
    function savedItem(patch: Partial<VocabularyItem> = {}): VocabularyItem {
      return {
        id: 'voc-1',
        bookId: 'book-1',
        text: 'levain',
        kind: 'word',
        sentence: 'Voici le levain.',
        sense: null,
        baseForm: null,
        language: 'fr',
        page: 20,
        positionLabel: '00:20',
        anchor: { format: 'video', t: 20, from: 8, to: 9 },
        createdAt: '2026-11-01T10:00:00.000Z',
        sentAt: null,
        sentNotebookId: null,
        sentNoteId: null,
        ...patch,
      }
    }

    it('Translate da seleção: pausa o vídeo, o popover recebe o trecho e o tempo, e o Espaço recomeça a frase', async () => {
      await open()
      emit({ status: 'playing', time: 10.5 })
      selectText(1, 3, 11)
      click(languageButton('Translate'))
      expect(seen.translate).toMatchObject({
        text: 'commence',
        sentence: 'On commence tôt.',
        positionLabel: '00:10',
        sourceLanguage: 'fr',
        targetLanguage: 'pt',
        savedItem: false,
        standalone: false,
      })
      expect(seen.translate!.minTop).toBeTypeOf('number')
      expect(player().pause).toHaveBeenCalledTimes(1)
      // A barra sai, a seleção fica.
      expect(selectionBar()).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(false)

      emit({ status: 'paused', time: 10.6 })
      expect(find('[data-video-message]')!.textContent).toBe(PAUSED)
      press(' ')
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.9 })
      expect(find('[data-video-message]')).toBeNull()

      // Esc fecha o Translate antes de limpar a seleção.
      press('Escape')
      expect(find('[data-test-translate]')).toBeNull()
      expect(document.getSelection()!.isCollapsed).toBe(false)
    })

    it('T sem seleção traduz a frase que toca; L a toca uma vez no player', async () => {
      await open()
      emit({ status: 'playing', time: 20.5 })
      press('t')
      expect(seen.translate).toMatchObject({
        text: 'Voici le levain.',
        sentence: 'Voici le levain.',
        positionLabel: '00:20',
      })
      // O Listen do popover toca o trecho no próprio player.
      act(() => seen.translate!.onListen('Voici le levain.'))
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      act(() => seen.translate!.onClose())
      expect(find('[data-test-translate]')).toBeNull()

      emit({ status: 'paused', time: 21 })
      const plays = player().play.mock.calls.length
      press('l')
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      expect(player().play.mock.calls.length).toBe(plays + 1)
    })

    it('a língua corrigida com o Translate aberto refaz as frases: o Translate segue no mesmo trecho', async () => {
      await open()
      emit({ status: 'playing', time: 20.5 })
      press('t')
      expect(seen.translate).toMatchObject({ text: 'Voici le levain.' })
      book = { ...book, language: 'en' }
      act(() => draw())
      expect(find('[data-test-translate]')).not.toBeNull()
      expect(seen.translate).toMatchObject({ text: 'Voici le levain.', positionLabel: '00:20' })
      act(() => seen.translate!.onListen('Voici le levain.'))
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
    })

    it('Listen da barra toca, no player, as frases da seleção', async () => {
      await open()
      emit({ status: 'playing', time: 31 })
      emit({ status: 'paused', time: 31.2 })
      selectText(1, 3, 11)
      click(languageButton('Listen'))
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(selectionBar()).toBeNull()
    })

    it('Add to vocabulary (e a tecla V): o item entra com o lugar no vídeo, sem tradução', async () => {
      await open()
      selectText(1, 3, 11)
      await clickAndSettle(languageButton('Add to vocabulary'))
      expect(mocks.saveVocabularyItem).toHaveBeenCalledTimes(1)
      expect(mocks.saveVocabularyItem.mock.calls[0][0]).toMatchObject({
        bookId: 'book-1',
        text: 'commence',
        sentence: 'On commence tôt.',
        sense: null,
        page: 10,
        positionLabel: '00:10',
        anchor: { format: 'video', t: 10, from: 4, to: 5 },
      })
      expect(toast()).toContain('Added to vocabulary · 00:10')
      expect(selectionBar()).toBeNull()

      selectText(1, 3, 11)
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }))
        for (let i = 0; i < 10; i++) await Promise.resolve()
      })
      expect(mocks.saveVocabularyItem).toHaveBeenCalledTimes(1)
      expect(toast()).toContain('Already in your vocabulary')
    })

    it('aba Vocabulary: o item leva o vídeo à frase sem tocar; "Listen to list" toca as frases no player', async () => {
      localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
      vocabularyRows = [savedItem()]
      await open()
      emit({ status: 'playing', time: 5 })
      emit({ status: 'paused', time: 6 })
      click(find('[data-video-left-tab="vocabulary"]')!)
      const item = find('[title="Go to this place in the video"]')!
      expect(item.textContent).toContain('levain')

      click(item)
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      expect(player().play).not.toHaveBeenCalled()
      expect(find('[data-video-transcript]')!.getAttribute('data-current-sentence')).toBe('2')

      const listen = Array.from(host.querySelectorAll('aside button')).find((b) =>
        b.textContent?.includes('Listen to list'),
      )!
      click(listen)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
    })

    it('vídeo na língua do usuário: sem a aba Vocabulary e sem as teclas T, V e L', async () => {
      localStorage.setItem('monet:native-language', 'fr')
      localStorage.setItem('monet:video-reader-sidepanel-collapsed', '0')
      await open()
      emit({ status: 'playing', time: 20.5 })
      expect(find('[data-video-left-tab]')).toBeNull()
      for (const key of ['t', 'v', 'l']) expect(press(key).defaultPrevented).toBe(false)
      expect(find('[data-test-translate]')).toBeNull()
      expect(player().seek).not.toHaveBeenCalled()
    })

    it('Hide text: as frases borradas, o Reveal e o S mostram a que toca, e selecionar não abre a barra', async () => {
      await open()
      emit({ status: 'playing', time: 20.5 })
      const area = find('[data-video-transcript]')!
      const hide = find('[data-video-hide-text]')!
      expect(find('[data-video-reveal]')).toBeNull()
      click(hide)
      expect(hide.getAttribute('aria-pressed')).toBe('true')
      expect(area.getAttribute('data-text-hidden')).toBe('on')

      const reveal = find<HTMLButtonElement>('[data-video-reveal]')!
      expect(reveal.getAttribute('title')).toBe('Show the sentence that is playing (S)')
      click(reveal)
      expect(find('[data-s="2"]')!.hasAttribute('data-revealed')).toBe(true)
      expect(find('[data-s="3"]')!.hasAttribute('data-revealed')).toBe(false)

      emit({ status: 'playing', time: 30.5 })
      advance(100)
      press('s')
      expect(find('[data-s="3"]')!.hasAttribute('data-revealed')).toBe(true)

      selectText(0, 0, 7)
      expect(selectionBar()).toBeNull()

      click(hide)
      expect(area.getAttribute('data-text-hidden')).toBe('off')
      expect(host.querySelectorAll('[data-revealed]')).toHaveLength(0)
      expect(find('[data-video-reveal]')).toBeNull()
    })
  })
})
