import { act, useEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoBook } from '../../types'
import type { VideoPlayer, VideoPlayerOptions, VideoPlayerSnapshot } from '../../lib/videoPlayer'
import type { VideoFile, VideoTranscript } from '../../lib/videoTranscript'

// O player é de mentira: o teste diz o que ele "informa" e confere o que o leitor
// pede a ele. Nada carrega o YouTube. Todo título, texto e id é inventado.
const mocks = vi.hoisted(() => ({ create: vi.fn() }))

vi.mock('../../lib/youtubeFramePlayer', () => ({ createYoutubeFramePlayer: mocks.create }))

import { TranscriptSheet } from './TranscriptSheet'
import { useVideoPlayback, type VideoPlayback } from './useVideoPlayback'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface FakePlayer extends VideoPlayer {
  options: VideoPlayerOptions
  mount: ReturnType<typeof vi.fn<(container: HTMLElement) => void>>
  destroy: ReturnType<typeof vi.fn<() => void>>
  play: ReturnType<typeof vi.fn<() => void>>
  pause: ReturnType<typeof vi.fn<() => void>>
  seek: ReturnType<typeof vi.fn<(seconds: number) => void>>
  setRate: ReturnType<typeof vi.fn<(rate: number) => void>>
  blur: ReturnType<typeof vi.fn<() => void>>
  // O player informa algo: os campos dados mudam, e quem assina é avisado.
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

// Quatro frases em dois parágrafos, começando em 4, 10, 20 e 30 s.
const TRANSCRIPT: VideoTranscript = {
  sentences: [
    { index: 0, text: 'Bonjour à tous.', start: 4, end: 9, from: 0, to: 3, paragraph: 0 },
    { index: 1, text: 'On commence tôt.', start: 10, end: 19, from: 3, to: 6, paragraph: 0 },
    { index: 2, text: 'Voici le levain.', start: 20, end: 29, from: 6, to: 9, paragraph: 1 },
    { index: 3, text: 'Il faut attendre.', start: 30, end: 39, from: 9, to: 12, paragraph: 1 },
  ],
  paragraphs: [
    { index: 0, start: 4, first: 0, last: 2, chapterTitle: null },
    { index: 1, start: 20, first: 2, last: 4, chapterTitle: null },
  ],
  starts: [4, 10, 20, 30],
}

// Do arquivo, o hook só lê se o vídeo se deixa embutir e como o tempo veio.
function videoFile(patch: Partial<VideoFile> = {}): VideoFile {
  return { embeddable: true, source: { timing: 'word' }, ...patch } as VideoFile
}

// Legenda do autor: o tempo é por bloco, e o fim da frase ganha uma margem.
const blockFile = () => videoFile({ source: { timing: 'block' } as VideoFile['source'] })

// As mesmas frases com outro fim (e outro começo) numa delas.
function transcriptWith(index: number, patch: { start?: number; end?: number }): VideoTranscript {
  const sentences = TRANSCRIPT.sentences.map((sentence) =>
    sentence.index === index ? { ...sentence, ...patch } : sentence,
  )
  return { ...TRANSCRIPT, sentences, starts: sentences.map((sentence) => sentence.start) }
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
let latest: VideoPlayback
const onPosition = vi.fn<(seconds: number) => void>()
const noop = () => {}

interface ProbeProps {
  book: VideoBook
  file: VideoFile | null
  transcript: VideoTranscript | null
  mincerRecording: boolean
}

// O que o leitor faz em volta do hook: o lugar do quadro (que some nas faixas de
// erro) e a área com a transcrição.
function Probe({ book, file, transcript, mincerRecording }: ProbeProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const playback = useVideoPlayback({ book, file, transcript, frameRef, areaRef, mincerRecording, onPosition })
  useEffect(() => {
    latest = playback
  })
  const hasPlayer = playback.status !== 'offline' && playback.status !== 'blocked' && playback.status !== 'unavailable'
  return (
    <div>
      {hasPlayer && <div ref={frameRef} data-frame />}
      <div ref={areaRef} tabIndex={-1} data-area>
        {transcript && (
          <TranscriptSheet transcript={transcript} fontScale={1} onParagraphTime={noop} onSentenceClick={noop} />
        )}
      </div>
    </div>
  )
}

function render(props: Partial<ProbeProps> = {}) {
  act(() => {
    root.render(
      <Probe book={videoBook()} file={videoFile()} transcript={TRANSCRIPT} mincerRecording={false} {...props} />,
    )
  })
}

const player = () => players[players.length - 1]

// O player informa algo agora (a posição, quando vem, é desta hora).
function emit(patch: Partial<VideoPlayerSnapshot>) {
  act(() => player().emit('time' in patch ? { receivedAt: performance.now(), ...patch } : patch))
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const currentParagraphs = () =>
  Array.from(host.querySelectorAll('p[data-current]')).map((p) => p.getAttribute('data-p'))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] })
  vi.clearAllMocks()
  players = []
  mocks.create.mockImplementation(fakePlayer)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('useVideoPlayback', () => {
  it('ao abrir: monta o player parado, um pouco antes do ponto salvo, e marca a frase dele', () => {
    render()
    expect(players).toHaveLength(1)
    expect(player().options).toEqual({ videoId: 'EXAMPLEID01', startSec: 19 })
    expect(player().mount).toHaveBeenCalledWith(host.querySelector('[data-frame]'))
    expect(player().play).not.toHaveBeenCalled()
    expect(player().seek).not.toHaveBeenCalled()
    expect(latest.status).toBe('loading')
    expect(latest.ad).toBe(false)
    expect(latest.current).toBe(2)
    expect(latest.positionNow()).toBe(21)
    expect(currentParagraphs()).toEqual(['1'])
  })

  it('vídeo novo: começa do zero, sem frase marcada', () => {
    render({ book: videoBook({ resumeSec: 0, lastPage: 1 }) })
    expect(player().options.startSec).toBe(0)
    expect(latest.current).toBe(-1)
    expect(currentParagraphs()).toEqual([])
  })

  it('sem a transcrição carregada não há player nem frase', () => {
    render({ file: null, transcript: null })
    expect(players).toHaveLength(0)
    expect(latest.status).toBe('loading')
    expect(latest.current).toBe(-1)

    render()
    expect(players).toHaveLength(1)
    expect(latest.current).toBe(2)
  })

  it('tocando: a marca acompanha a posição, entre uma mensagem do player e a seguinte', () => {
    render()
    emit({ status: 'ready' })
    expect(latest.status).toBe('ready')

    act(() => latest.play())
    expect(player().play).toHaveBeenCalledTimes(1)
    expect(player().seek).not.toHaveBeenCalled()

    // O vídeo começa um pouco antes do ponto salvo: a marca volta à frase de lá.
    emit({ status: 'playing', time: 19.2 })
    expect(latest.status).toBe('playing')
    expect(latest.current).toBe(1)
    expect(currentParagraphs()).toEqual(['0'])

    advance(900)
    expect(latest.current).toBe(2)
    expect(currentParagraphs()).toEqual(['1'])
    expect(latest.positionNow()).toBeCloseTo(20.1, 1)

    emit({ time: 30.4 })
    expect(latest.current).toBe(3)
  })

  it('carregando no meio do vídeo, a marca espera', () => {
    render()
    emit({ status: 'playing', time: 12 })
    expect(latest.current).toBe(1)
    emit({ status: 'buffering', time: 31 })
    advance(500)
    expect(latest.current).toBe(1)
    emit({ status: 'playing' })
    expect(latest.current).toBe(3)
  })

  it('parado, a marca segue a posição que o player informa (a barra do YouTube)', () => {
    render()
    emit({ status: 'playing', time: 12 })
    emit({ status: 'paused', time: 12.5 })
    emit({ time: 33 })
    expect(latest.current).toBe(3)
  })

  it('toggle toca e pausa', () => {
    render()
    emit({ status: 'ready' })
    act(() => latest.toggle())
    expect(player().play).toHaveBeenCalledTimes(1)
    emit({ status: 'playing', time: 19.2 })
    act(() => latest.toggle())
    expect(player().pause).toHaveBeenCalledTimes(1)
    emit({ status: 'paused' })
    act(() => latest.toggle())
    expect(player().play).toHaveBeenCalledTimes(2)
  })

  it('com o player ainda carregando, tocar não faz nada', () => {
    render()
    act(() => latest.play())
    act(() => latest.toggle())
    expect(player().play).not.toHaveBeenCalled()
  })

  it('pausar só chega ao player quando o vídeo toca', () => {
    render()
    emit({ status: 'ready' })
    act(() => latest.pause())
    expect(player().pause).not.toHaveBeenCalled()
  })

  describe('posição de retomada', () => {
    it('grava a cada 5 s enquanto toca, ao pausar, e não repete o que já gravou', () => {
      render()
      emit({ status: 'playing', time: 19.2 })
      advance(4900)
      expect(onPosition).not.toHaveBeenCalled()
      advance(100)
      expect(onPosition).toHaveBeenCalledTimes(1)
      expect(onPosition).toHaveBeenLastCalledWith(24.2)

      emit({ status: 'paused', time: 25.04 })
      expect(onPosition).toHaveBeenCalledTimes(2)
      expect(onPosition).toHaveBeenLastCalledWith(25)

      // Parado, nada novo a gravar: nem com o tempo, nem ao sair.
      advance(20000)
      act(() => root.render(null))
      expect(onPosition).toHaveBeenCalledTimes(2)
    })

    it('grava ao desmontar, com o vídeo tocando', () => {
      render()
      emit({ status: 'playing', time: 19.2 })
      advance(2000)
      act(() => root.render(null))
      expect(onPosition).toHaveBeenCalledTimes(1)
      expect(onPosition).toHaveBeenLastCalledWith(21.2)
      expect(player().destroy).toHaveBeenCalledTimes(1)
    })

    it('abrir e fechar sem tocar não grava nada', () => {
      render()
      emit({ status: 'ready' })
      act(() => root.render(null))
      expect(onPosition).not.toHaveBeenCalled()
    })
  })

  describe('seekToSentence', () => {
    it('tocando: salta um pouco antes da frase, toca, e a marca vai na hora', () => {
      render()
      emit({ status: 'playing', time: 5 })
      expect(latest.current).toBe(0)

      act(() => latest.seekToSentence(2, { play: true }))
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(19.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)
      expect(latest.positionNow()).toBe(19.85)
    })

    it('a posição de antes do salto, chegando atrasada, não leva a marca de volta', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.seekToSentence(2, { play: true }))

      advance(10)
      emit({ time: 5.3 })
      expect(latest.current).toBe(2)
      advance(400)
      expect(latest.current).toBe(2)
      expect(latest.positionNow()).toBe(19.85)

      // O player confirma o salto: ainda antes do começo da frase, a marca fica.
      emit({ status: 'buffering', time: 19.85 })
      emit({ status: 'playing' })
      advance(100)
      expect(latest.current).toBe(2)
      expect(latest.positionNow()).toBeCloseTo(19.95, 2)

      // Daí em diante a marca anda com o vídeo.
      advance(10100)
      expect(latest.current).toBe(3)
    })

    it('se o player não vai ao destino, a marca volta a seguir o que ele informa', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.seekToSentence(3, { play: true }))
      advance(1900)
      emit({ time: 7 })
      expect(latest.current).toBe(3)
      advance(200)
      expect(latest.current).toBe(0)
    })

    it('sem tocar, com o vídeo pausado: salta e continua pausado', () => {
      render()
      emit({ status: 'playing', time: 5 })
      emit({ status: 'paused', time: 6 })
      act(() => latest.seekToSentence(3, { play: false }))
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.current).toBe(3)
    })

    it('sem tocar, antes de o vídeo começar: só marca a frase, e o play parte dela', () => {
      render()
      emit({ status: 'ready' })
      act(() => latest.seekToSentence(3, { play: false }))
      // Um salto aqui faria o vídeo tocar sozinho.
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.current).toBe(3)
      expect(latest.positionNow()).toBe(29.85)

      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(player().play).toHaveBeenCalledTimes(1)

      // O recomeço vale uma vez.
      emit({ status: 'playing', time: 29.85 })
      emit({ status: 'paused', time: 31 })
      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledTimes(1)
    })

    it('o play dado no próprio player também parte da frase marcada', () => {
      render()
      emit({ status: 'ready' })
      act(() => latest.seekToSentence(3, { play: false }))
      emit({ status: 'playing' })
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(latest.current).toBe(3)
    })

    it('tocar uma frase antes de o vídeo começar: salta e toca', () => {
      render()
      emit({ status: 'ready' })
      act(() => latest.seekToSentence(0, { play: true }))
      expect(player().seek).toHaveBeenCalledWith(3.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(0)
    })

    it('com o player carregando: a frase fica marcada e nada toca sozinho quando ele fica pronto', () => {
      render()
      act(() => latest.seekToSentence(1, { play: true }))
      expect(latest.current).toBe(1)
      emit({ status: 'ready' })
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()

      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('a primeira frase de um vídeo que começa falando: o salto não passa do zero', () => {
      const transcript: VideoTranscript = {
        ...TRANSCRIPT,
        sentences: [{ ...TRANSCRIPT.sentences[0], start: 0.1 }, ...TRANSCRIPT.sentences.slice(1)],
        starts: [0.1, 10, 20, 30],
      }
      render({ transcript })
      emit({ status: 'ready' })
      act(() => latest.seekToSentence(0, { play: true }))
      expect(player().seek).toHaveBeenCalledWith(0)
    })

    it('frase que não existe: nada acontece', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.seekToSentence(99, { play: true }))
      expect(player().seek).not.toHaveBeenCalled()
      expect(latest.current).toBe(0)
    })
  })

  describe("pause('translate')", () => {
    it('o play seguinte recomeça do início da frase que tocava', () => {
      render()
      emit({ status: 'playing', time: 14 })
      expect(latest.current).toBe(1)

      act(() => latest.pause('translate'))
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 14.2 })

      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('a pausa comum retoma de onde parou', () => {
      render()
      emit({ status: 'playing', time: 14 })
      act(() => latest.pause())
      emit({ status: 'paused', time: 14.2 })
      act(() => latest.play())
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('se o usuário leva o vídeo a outra frase pela barra do YouTube, o recomeço deixa de valer', () => {
      render()
      emit({ status: 'playing', time: 14 })
      act(() => latest.pause('translate'))
      emit({ status: 'paused', time: 14.2 })
      emit({ time: 32 })
      expect(latest.current).toBe(3)
      act(() => latest.play())
      expect(player().seek).not.toHaveBeenCalled()
    })
  })

  describe('anúncio', () => {
    it('a duração informada diferente da do vídeo: a marca e a posição esperam, e nada salta', () => {
      render()
      emit({ status: 'playing', time: 12, duration: 162 })
      expect(latest.ad).toBe(false)
      expect(latest.current).toBe(1)

      emit({ duration: 15, time: 0.4 })
      expect(latest.ad).toBe(true)
      advance(3000)
      emit({ time: 3.4 })
      expect(latest.current).toBe(1)
      expect(latest.positionNow()).toBe(12)

      act(() => latest.seekToSentence(3, { play: true }))
      expect(player().seek).not.toHaveBeenCalled()
      expect(latest.current).toBe(1)

      // A posição do anúncio não vira o ponto de retomada: o que se grava é a
      // última posição do vídeo.
      advance(5000)
      expect(onPosition).toHaveBeenCalledTimes(1)
      expect(onPosition).toHaveBeenLastCalledWith(12)

      emit({ duration: 162, time: 12.1 })
      expect(latest.ad).toBe(false)
      advance(8000)
      expect(latest.current).toBe(2)
    })
  })

  describe('sem player', () => {
    it('sem internet ao abrir: não monta o quadro; "Try again" com a internet de volta monta', () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      render()
      expect(latest.status).toBe('offline')
      expect(players).toHaveLength(0)
      // A transcrição funciona: a frase do ponto salvo está marcada.
      expect(latest.current).toBe(2)

      act(() => latest.retry())
      expect(latest.status).toBe('offline')
      expect(players).toHaveLength(0)

      onLine.mockReturnValue(true)
      act(() => latest.retry())
      expect(latest.status).toBe('loading')
      expect(players).toHaveLength(1)
      expect(player().mount).toHaveBeenCalledWith(host.querySelector('[data-frame]'))
    })

    it('vídeo que não se deixa embutir: não monta o quadro até o "Try again"', () => {
      render({ file: videoFile({ embeddable: false }) })
      expect(latest.status).toBe('blocked')
      expect(players).toHaveLength(0)

      act(() => latest.retry())
      expect(latest.status).toBe('loading')
      expect(players).toHaveLength(1)
    })

    it('player indisponível: "Try again" troca o player, parado perto de onde o vídeo estava', () => {
      render()
      emit({ status: 'playing', time: 31 })
      emit({ status: 'unavailable', errorCode: 150 })
      expect(latest.status).toBe('unavailable')
      expect(host.querySelector('[data-frame]')).toBeNull()

      act(() => latest.retry())
      expect(players).toHaveLength(2)
      expect(players[0].destroy).toHaveBeenCalledTimes(1)
      expect(player().options).toEqual({ videoId: 'EXAMPLEID01', startSec: 29 })
      expect(player().mount).toHaveBeenCalledWith(host.querySelector('[data-frame]'))
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.status).toBe('loading')
      expect(latest.current).toBe(3)
    })

    it('clicar numa frase sem player marca a frase, e é dela que o vídeo parte depois', () => {
      render({ file: videoFile({ embeddable: false }) })
      act(() => latest.seekToSentence(1, { play: true }))
      expect(latest.current).toBe(1)
      expect(latest.positionNow()).toBe(9.85)

      act(() => latest.retry())
      expect(player().options.startSec).toBe(7)
      emit({ status: 'ready' })
      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledWith(9.85)
    })
  })

  describe('foco do teclado', () => {
    it('um clique no player leva o foco ao quadro: o leitor o tira de lá e o põe na transcrição', () => {
      render()
      // Um elemento que só se diz <iframe>: o de verdade tentaria carregar uma página.
      const frame = document.createElement('div')
      Object.defineProperty(frame, 'tagName', { value: 'IFRAME' })
      host.querySelector('[data-frame]')!.appendChild(frame)
      const area = host.querySelector<HTMLElement>('[data-area]')!
      vi.spyOn(document, 'activeElement', 'get').mockReturnValue(frame)
      const windowFocus = vi.spyOn(window, 'focus').mockImplementation(() => {})
      const areaFocus = vi.spyOn(area, 'focus')

      window.dispatchEvent(new Event('blur'))
      expect(player().blur).not.toHaveBeenCalled()
      advance(0)
      expect(player().blur).toHaveBeenCalledTimes(1)
      expect(windowFocus).toHaveBeenCalledTimes(1)
      expect(areaFocus).toHaveBeenCalledWith({ preventScroll: true })
    })

    it('a janela perdendo o foco por outro motivo não mexe em nada', () => {
      render()
      const windowFocus = vi.spyOn(window, 'focus').mockImplementation(() => {})
      window.dispatchEvent(new Event('blur'))
      advance(0)
      expect(player().blur).not.toHaveBeenCalled()
      expect(windowFocus).not.toHaveBeenCalled()
    })
  })

  describe('modal', () => {
    async function openModal(): Promise<HTMLElement> {
      const modal = document.createElement('div')
      modal.innerHTML = '<div role="dialog" aria-modal="true"></div>'
      document.body.appendChild(modal)
      // O aviso da mudança no DOM chega numa microtarefa.
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      return modal
    }

    it('um modal que abre com o vídeo tocando pausa o vídeo', async () => {
      render()
      emit({ status: 'playing', time: 12 })
      const modal = await openModal()
      expect(player().pause).toHaveBeenCalledTimes(1)
      modal.remove()
    })

    it('com o vídeo parado, o modal não pede nada ao player', async () => {
      render()
      emit({ status: 'ready' })
      const modal = await openModal()
      expect(player().pause).not.toHaveBeenCalled()
      modal.remove()
    })
  })

  describe('janela escondida', () => {
    function setHidden(hidden: boolean) {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }

    afterEach(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    })

    it('na bandeja ou minimizada, o vídeo que toca pausa, a posição fica e ele não volta sozinho', () => {
      render()
      emit({ status: 'playing', time: 47 })
      onPosition.mockClear()
      setHidden(true)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(onPosition).toHaveBeenCalledWith(47)
      setHidden(false)
      expect(player().play).not.toHaveBeenCalled()
    })

    it('com o vídeo parado, esconder a janela não pede nada ao player', () => {
      render()
      emit({ status: 'paused', time: 30 })
      setHidden(true)
      expect(player().pause).not.toHaveBeenCalled()
    })
  })

  it('o código do erro do player fica no estado; o tempo limite não tem código, e o Try again o limpa', () => {
    render()
    emit({ status: 'unavailable', errorCode: 150 })
    expect(latest.status).toBe('unavailable')
    expect(latest.errorCode).toBe(150)
    act(() => latest.retry())
    expect(latest.errorCode).toBeNull()
    emit({ status: 'unavailable', errorCode: null })
    expect(latest.errorCode).toBeNull()
  })

  // A pausa no fim da frase é agendada pelo relógio local, 20 ms antes do fim.
  // Os testes conferem a hora com uma folga de poucos ms para cada lado.
  describe('Pause at end', () => {
    it('para no fim da frase que toca, sem esperar a posição do player', () => {
      render()
      emit({ status: 'playing', time: 12 })
      expect(latest.pauseAtEnd).toBe(false)
      act(() => latest.togglePauseAtEnd())
      expect(latest.pauseAtEnd).toBe(true)
      expect(latest.loop).toBe(false)

      // A frase 1 acaba em 19 s: faltam 7 s.
      advance(6970)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(false)
      expect(latest.current).toBe(1)
    })

    it('o play seguinte segue para a próxima frase, e para no fim dela', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })

      act(() => latest.play())
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(player().seek).not.toHaveBeenCalled()
      emit({ status: 'playing', time: 18.98 })
      // O fim da frase 1 já foi tratado: o vídeo passa por ele sem parar de novo.
      advance(1100)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)

      // A frase 2 acaba em 29 s: 10,02 s depois do play.
      advance(8890)
      expect(player().pause).toHaveBeenCalledTimes(1)
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(2)
      expect(latest.current).toBe(2)
    })

    it('repetir a frase depois da pausa: o fim dela volta a valer', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })

      act(() => latest.replay())
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.85 })
      // De 9,85 s a 19 s, menos a folga: 9,13 s.
      advance(9120)
      expect(player().pause).toHaveBeenCalledTimes(1)
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(2)
    })

    it('a velocidade entra na conta, e uma troca no meio da frase refaz a previsão', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(1000)
      // A 0,5×, os 6 s que faltam levam 12 s.
      emit({ time: 13, rate: 0.5 })
      advance(11970)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('desligado antes do fim, o vídeo não para', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(6900)
      act(() => latest.togglePauseAtEnd())
      expect(latest.pauseAtEnd).toBe(false)
      advance(5000)
      expect(player().pause).not.toHaveBeenCalled()
    })

    it('carregando no meio da frase, a pausa espera o vídeo voltar', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(3000)
      emit({ status: 'buffering', time: 15 })
      advance(10000)
      expect(player().pause).not.toHaveBeenCalled()
      emit({ status: 'playing', time: 15 })
      advance(3970)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('ligado num silêncio depois do fim da frase: para na hora', () => {
      render({ transcript: transcriptWith(1, { end: 13 }) })
      emit({ status: 'playing', time: 15 })
      expect(latest.current).toBe(1)
      act(() => latest.togglePauseAtEnd())
      advance(0)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('num anúncio nada é agendado', () => {
      render()
      emit({ status: 'playing', time: 12, duration: 162 })
      act(() => latest.togglePauseAtEnd())
      emit({ duration: 15, time: 0.4 })
      advance(20000)
      expect(player().pause).not.toHaveBeenCalled()
    })

    it('a pausa que passa um nada do fim não leva a marca à frase seguinte', () => {
      // A frase 1 acaba onde a 2 começa.
      render({ transcript: transcriptWith(1, { end: 20 }) })
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(7985)
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 20.004 })
      expect(latest.current).toBe(1)

      // Voltando a tocar, a marca segue, e o fim a respeitar é o da frase 2.
      act(() => latest.play())
      emit({ status: 'playing', time: 20.004 })
      expect(latest.current).toBe(2)
      advance(8990)
      expect(player().pause).toHaveBeenCalledTimes(2)
    })

    it('até o player confirmar a pausa, o relógio local não leva a marca adiante nem desfaz o fim tratado', () => {
      render({ transcript: transcriptWith(1, { end: 20 }) })
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(7985)
      expect(player().pause).toHaveBeenCalledTimes(1)

      // O player ainda não respondeu: pelo relógio local, a posição já entrou na
      // frase 2.
      advance(200)
      expect(latest.positionNow()).toBeGreaterThan(20)
      expect(latest.current).toBe(1)
      emit({ time: 19.99 })
      emit({ status: 'paused' })
      expect(latest.current).toBe(1)

      // O play seguinte não para de novo no mesmo fim.
      act(() => latest.play())
      emit({ status: 'playing', time: 19.99 })
      advance(100)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)
    })

    it('tempo por bloco: o fim ganha uma margem, e a marca espera por ele', () => {
      // A frase 1 acaba em 19,9 s e a 2 começa em 20 s: com a margem, o fim a
      // respeitar (20,15 s) cai dentro da frase seguinte.
      render({ file: blockFile(), transcript: transcriptWith(1, { end: 19.9 }) })
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(8050)
      expect(player().pause).not.toHaveBeenCalled()
      expect(latest.current).toBe(1)
      advance(100)
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 20.13 })
      expect(latest.current).toBe(1)

      act(() => latest.play())
      emit({ status: 'playing', time: 20.13 })
      advance(100)
      expect(latest.current).toBe(2)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('tempo por palavra: sem margem', () => {
      render({ transcript: transcriptWith(1, { end: 19.9 }) })
      emit({ status: 'playing', time: 12 })
      act(() => latest.togglePauseAtEnd())
      advance(7870)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })
  })

  describe('Loop', () => {
    it('no fim da frase: para, espera 0,7 s e volta ao começo dela tocando, até desligar', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.toggleLoop())
      expect(latest.loop).toBe(true)
      expect(latest.pauseAtEnd).toBe(false)

      advance(6985)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(true)
      emit({ status: 'paused', time: 18.98 })
      expect(latest.gap).toBe(true)
      advance(650)
      expect(player().seek).not.toHaveBeenCalled()
      advance(100)
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(false)
      expect(latest.current).toBe(1)

      // A segunda volta: de 9,85 s a 19 s.
      emit({ status: 'playing', time: 9.85 })
      advance(9120)
      expect(player().pause).toHaveBeenCalledTimes(1)
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(2)
      emit({ status: 'paused', time: 18.98 })
      advance(700)
      expect(player().seek).toHaveBeenCalledTimes(2)
      expect(player().play).toHaveBeenCalledTimes(2)

      // Desligado, a frase toca até o fim e o vídeo segue.
      emit({ status: 'playing', time: 9.85 })
      act(() => latest.toggleLoop())
      expect(latest.loop).toBe(false)
      advance(15000)
      expect(player().pause).toHaveBeenCalledTimes(2)
      expect(latest.current).toBe(2)
    })

    it('Loop e Pause at end não ficam ligados juntos', () => {
      render()
      act(() => latest.togglePauseAtEnd())
      act(() => latest.toggleLoop())
      expect([latest.pauseAtEnd, latest.loop]).toEqual([false, true])
      act(() => latest.togglePauseAtEnd())
      expect([latest.pauseAtEnd, latest.loop]).toEqual([true, false])
      act(() => latest.togglePauseAtEnd())
      expect([latest.pauseAtEnd, latest.loop]).toEqual([false, false])
    })

    it('desligado no silêncio entre duas voltas: o vídeo fica parado', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.toggleLoop())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })
      act(() => latest.toggleLoop())
      expect(latest.gap).toBe(false)
      advance(2000)
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()
    })

    it('pausar no silêncio desfaz a volta, e o play seguinte recomeça a frase', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.toggleLoop())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })

      // Para quem olha o vídeo está tocando: o botão pausa.
      act(() => latest.toggle())
      expect(latest.gap).toBe(false)
      expect(player().pause).toHaveBeenCalledTimes(1)
      advance(2000)
      expect(player().seek).not.toHaveBeenCalled()

      act(() => latest.toggle())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.loop).toBe(true)
    })

    it('ir a outra frase no silêncio desfaz a volta e continua tocando', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.toggleLoop())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })

      act(() => latest.stepSentence(1))
      expect(latest.gap).toBe(false)
      expect(latest.current).toBe(2)
      expect(player().seek).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledWith(19.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      advance(2000)
      expect(player().seek).toHaveBeenCalledTimes(1)
    })

    it('o vídeo levado a outro ponto pela barra do YouTube, no silêncio: a volta não acontece', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.toggleLoop())
      advance(6985)
      emit({ status: 'paused', time: 18.98 })
      emit({ time: 33 })
      expect(latest.current).toBe(3)
      expect(latest.gap).toBe(false)
      advance(2000)
      expect(player().seek).not.toHaveBeenCalled()
    })
  })

  describe('playRange', () => {
    it('toca da primeira frase ao fim da última e para, sem parar no meio', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playRange(1, 2))
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(1)

      // De 9,85 s ao fim da frase 2 (29 s), menos a folga: 19,13 s.
      emit({ status: 'playing', time: 9.85 })
      advance(19120)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)

      // A faixa vale uma vez: depois dela o vídeo segue sem parar.
      emit({ status: 'paused', time: 28.98 })
      act(() => latest.play())
      emit({ status: 'playing', time: 28.98 })
      advance(15000)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('com Pause at end ligado, a faixa passa pelo fim das frases de dentro', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.togglePauseAtEnd())
      act(() => latest.playRange(1, 2))
      emit({ status: 'playing', time: 9.85 })
      advance(19120)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('pausar no meio desiste da faixa', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playRange(1, 2))
      emit({ status: 'playing', time: 9.85 })
      advance(2000)
      act(() => latest.pause())
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 11.85 })
      act(() => latest.play())
      emit({ status: 'playing', time: 11.85 })
      advance(25000)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('ir a outra frase desiste da faixa', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playRange(0, 1))
      act(() => latest.seekToSentence(2, { play: true }))
      emit({ status: 'playing', time: 19.85 })
      advance(25000)
      expect(player().pause).not.toHaveBeenCalled()
    })

    it('faixa que não existe: nada acontece', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playRange(2, 1))
      act(() => latest.playRange(0, 99))
      act(() => latest.playRange(-1, 1))
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()
    })
  })

  describe('playQueue', () => {
    it('plays the ranges one after the other, 0.7 s apart, and stops at the end of the last', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playQueue([[2, 2], [0, 0]]))
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      expect(player().play).toHaveBeenCalledTimes(1)

      // De 19,85 s ao fim da frase 2 (29 s), menos a folga.
      emit({ status: 'playing', time: 19.85 })
      advance(9135)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(true)
      emit({ status: 'paused', time: 28.98 })

      advance(690)
      expect(player().play).toHaveBeenCalledTimes(1)
      advance(10)
      expect(latest.gap).toBe(false)
      expect(player().seek).toHaveBeenLastCalledWith(3.85)
      expect(player().play).toHaveBeenCalledTimes(2)
      expect(latest.current).toBe(0)

      emit({ status: 'playing', time: 3.85 })
      advance(5135)
      expect(player().pause).toHaveBeenCalledTimes(2)
      emit({ status: 'paused', time: 8.98 })
      advance(3000)
      expect(player().play).toHaveBeenCalledTimes(2)
      expect(latest.gap).toBe(false)
    })

    it('pausing in the silence between two ranges drops the rest of the queue', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playQueue([[1, 1], [3, 3]]))
      emit({ status: 'playing', time: 9.85 })
      advance(9135)
      emit({ status: 'paused', time: 18.98 })
      expect(latest.gap).toBe(true)
      act(() => latest.toggle())
      expect(latest.gap).toBe(false)
      advance(3000)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(player().seek).not.toHaveBeenCalledWith(29.85)
    })

    it('a later playRange does not carry the old queue', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playQueue([[1, 1], [3, 3]]))
      act(() => latest.playRange(0, 0))
      emit({ status: 'playing', time: 3.85 })
      advance(5135)
      expect(player().pause).toHaveBeenCalledTimes(1)
      emit({ status: 'paused', time: 8.98 })
      advance(3000)
      expect(latest.gap).toBe(false)
      expect(player().play).toHaveBeenCalledTimes(2)
    })

    it('ranges that do not exist are left out; with none, nothing happens', () => {
      render()
      emit({ status: 'playing', time: 5 })
      act(() => latest.playQueue([[7, 8]]))
      expect(player().seek).not.toHaveBeenCalled()
      act(() => latest.playQueue([[5, 6], [1, 1]]))
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
    })
  })

  describe('frase anterior, seguinte e repetir', () => {
    it('tocando: salta e continua tocando', () => {
      render()
      emit({ status: 'playing', time: 12 })
      act(() => latest.stepSentence(1))
      expect(player().seek).toHaveBeenLastCalledWith(19.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)

      act(() => latest.stepSentence(-1))
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      expect(latest.current).toBe(1)
    })

    it('parado: salta e continua parado', () => {
      render()
      emit({ status: 'playing', time: 12 })
      emit({ status: 'paused', time: 12.5 })
      act(() => latest.stepSentence(1))
      expect(player().seek).toHaveBeenCalledWith(19.85)
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.current).toBe(2)
    })

    it('na última frase não há seguinte; na primeira, a anterior volta ao começo dela', () => {
      render()
      emit({ status: 'playing', time: 31 })
      emit({ status: 'paused', time: 31.5 })
      act(() => latest.stepSentence(1))
      expect(player().seek).not.toHaveBeenCalled()
      expect(latest.current).toBe(3)

      emit({ time: 5 })
      expect(latest.current).toBe(0)
      act(() => latest.stepSentence(-1))
      expect(player().seek).toHaveBeenCalledWith(3.85)
      expect(latest.current).toBe(0)
    })

    it('antes de o vídeo começar: a frase fica marcada, e o play parte dela', () => {
      render({ book: videoBook({ resumeSec: 0, lastPage: 1 }) })
      emit({ status: 'ready' })
      expect(latest.current).toBe(-1)
      act(() => latest.stepSentence(1))
      expect(latest.current).toBe(0)
      act(() => latest.stepSentence(1))
      expect(latest.current).toBe(1)
      expect(player().seek).not.toHaveBeenCalled()

      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('repetir com o vídeo tocando: a frase recomeça e o vídeo segue', () => {
      render()
      emit({ status: 'playing', time: 14 })
      act(() => latest.replay())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.85 })
      // Passa do fim da frase 1 (19 s) sem parar.
      advance(12000)
      expect(player().pause).not.toHaveBeenCalled()
      expect(latest.current).toBe(2)
    })

    it('repetir com o vídeo parado: a frase toca uma vez, e o vídeo para no fim dela', () => {
      render()
      emit({ status: 'playing', time: 14 })
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.85 })
      // De 9,85 s ao fim da frase 1 (19 s), menos a folga: 9,13 s.
      advance(9120)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(1)

      // Vale uma vez: o play seguinte segue adiante, sem parar de novo.
      emit({ status: 'paused', time: 18.98 })
      act(() => latest.play())
      expect(player().seek).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 18.98 })
      advance(15000)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(3)
    })

    it('repetir de novo no meio da frase que toca uma vez: recomeça, e ainda para no fim dela', () => {
      render()
      emit({ status: 'playing', time: 14 })
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      emit({ status: 'playing', time: 9.85 })
      advance(4000)
      act(() => latest.replay())
      expect(player().seek).toHaveBeenCalledTimes(2)
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      emit({ time: 9.85 })
      advance(9120)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(1)
    })

    it('repetir antes de o vídeo começar: a frase do ponto salvo toca uma vez e para', () => {
      render()
      emit({ status: 'ready' })
      act(() => latest.replay())
      expect(player().seek).toHaveBeenCalledWith(19.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 19.85 })
      // De 19,85 s ao fim da frase 2 (29 s), menos a folga.
      advance(9120)
      expect(player().pause).not.toHaveBeenCalled()
      advance(15)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.current).toBe(2)
    })

    it('repetir com o vídeo parado e o Loop ligado: a frase volta a se repetir', () => {
      render()
      emit({ status: 'playing', time: 14 })
      act(() => latest.toggleLoop())
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      expect(player().seek).toHaveBeenLastCalledWith(9.85)
      emit({ status: 'playing', time: 9.85 })
      advance(9135)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(true)
      // Depois do silêncio, a frase recomeça sozinha.
      advance(700)
      expect(player().seek).toHaveBeenCalledTimes(2)
      expect(player().play).toHaveBeenCalledTimes(2)
    })

    it('repetir com o vídeo parado e Pause at end ligado: para no fim da frase, como sempre', () => {
      render()
      emit({ status: 'playing', time: 14 })
      act(() => latest.togglePauseAtEnd())
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      emit({ status: 'playing', time: 9.85 })
      advance(9135)
      expect(player().pause).toHaveBeenCalledTimes(1)
      expect(latest.gap).toBe(false)
      expect(latest.current).toBe(1)
    })

    it('repetir sem frase (antes da primeira): nada acontece', () => {
      render({ book: videoBook({ resumeSec: 0, lastPage: 1 }) })
      emit({ status: 'ready' })
      act(() => latest.replay())
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()
    })
  })

  describe('velocidade', () => {
    it('é pedida ao player, e a que vale é a que ele informa de volta', () => {
      render()
      emit({ status: 'ready' })
      expect(latest.rate).toBe(1)
      act(() => latest.setRate(0.75))
      expect(player().setRate).toHaveBeenCalledWith(0.75)
      expect(latest.rate).toBe(1)
      emit({ rate: 0.75 })
      expect(latest.rate).toBe(0.75)
    })

    it('a velocidade escolhida no menu do próprio player também aparece', () => {
      render()
      emit({ status: 'playing', time: 12, rate: 1.5 })
      expect(latest.rate).toBe(1.5)
    })

    it('um player novo começa em 1×', () => {
      render()
      emit({ status: 'playing', time: 12, rate: 0.5 })
      emit({ status: 'unavailable', errorCode: 150 })
      act(() => latest.retry())
      expect(latest.rate).toBe(1)
    })
  })

  describe('Mincer gravando o som do sistema', () => {
    it('o play do app pergunta antes; "Cancel" desiste', () => {
      render({ mincerRecording: true })
      emit({ status: 'ready' })
      expect(latest.recording).toBeNull()

      act(() => latest.play())
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.recording).toBe('ask')
      act(() => latest.toggle())
      expect(player().play).not.toHaveBeenCalled()

      act(() => latest.cancelPlay())
      expect(latest.recording).toBeNull()
      expect(player().play).not.toHaveBeenCalled()
    })

    it('"Play anyway" toca, e vale até a gravação terminar', () => {
      render({ mincerRecording: true })
      emit({ status: 'ready' })
      act(() => latest.play())
      act(() => latest.playAnyway())
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.recording).toBeNull()

      emit({ status: 'playing', time: 19.2 })
      expect(latest.recording).toBeNull()
      emit({ status: 'paused', time: 22 })
      act(() => latest.play())
      expect(player().play).toHaveBeenCalledTimes(2)
      expect(latest.recording).toBeNull()

      // A gravação termina e outra começa: a pergunta volta.
      render({ mincerRecording: false })
      render({ mincerRecording: true })
      act(() => latest.play())
      expect(player().play).toHaveBeenCalledTimes(2)
      expect(latest.recording).toBe('ask')
    })

    it('a gravação termina com a pergunta aberta: a pergunta some', () => {
      render({ mincerRecording: true })
      emit({ status: 'ready' })
      act(() => latest.play())
      expect(latest.recording).toBe('ask')
      render({ mincerRecording: false })
      expect(latest.recording).toBeNull()
      act(() => latest.play())
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('clique numa frase com o vídeo parado: vai à frase, e o play espera a resposta', () => {
      render({ mincerRecording: true })
      emit({ status: 'playing', time: 12 })
      emit({ status: 'paused', time: 12.5 })

      act(() => latest.seekToSentence(3, { play: true }))
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.current).toBe(3)
      expect(latest.recording).toBe('ask')

      act(() => latest.playAnyway())
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(player().seek).toHaveBeenCalledTimes(1)
    })

    it('clique numa frase antes de o vídeo começar: nenhum salto (ele tocaria) até a resposta', () => {
      render({ mincerRecording: true })
      emit({ status: 'ready' })
      act(() => latest.seekToSentence(3, { play: true }))
      expect(player().seek).not.toHaveBeenCalled()
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.current).toBe(3)
      expect(latest.recording).toBe('ask')

      act(() => latest.playAnyway())
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(player().play).toHaveBeenCalledTimes(1)
    })

    it('repetir com o vídeo parado: a pergunta vem antes, e "Play anyway" toca a frase uma vez', () => {
      render({ mincerRecording: true })
      emit({ status: 'playing', time: 14 })
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      expect(player().seek).toHaveBeenCalledWith(9.85)
      expect(player().play).not.toHaveBeenCalled()
      expect(latest.recording).toBe('ask')

      act(() => latest.playAnyway())
      expect(player().play).toHaveBeenCalledTimes(1)
      emit({ status: 'playing', time: 9.85 })
      advance(9135)
      expect(player().pause).toHaveBeenCalledTimes(1)
    })

    it('"Cancel" na pergunta do repetir desiste também de parar no fim da frase', () => {
      render({ mincerRecording: true })
      emit({ status: 'playing', time: 14 })
      emit({ status: 'paused', time: 14.5 })
      act(() => latest.replay())
      act(() => latest.cancelPlay())
      expect(latest.recording).toBeNull()

      // Mais tarde, com a gravação terminada, o play segue sem parar na frase.
      render({ mincerRecording: false })
      act(() => latest.play())
      emit({ status: 'playing', time: 9.85 })
      advance(12000)
      expect(player().pause).not.toHaveBeenCalled()
    })

    it('com o player carregando, o clique numa frase não abre a pergunta', () => {
      render({ mincerRecording: true })
      act(() => latest.seekToSentence(1, { play: true }))
      expect(latest.recording).toBeNull()
      expect(latest.current).toBe(1)
    })

    it('o play dado no próprio player: o aviso sem pergunta, e o vídeo não é pausado', () => {
      render({ mincerRecording: true })
      emit({ status: 'ready' })
      act(() => latest.play())
      expect(latest.recording).toBe('ask')

      emit({ status: 'playing', time: 19.2 })
      expect(latest.recording).toBe('playing')
      expect(player().pause).not.toHaveBeenCalled()

      // Já tocando, ir a outra frase não pergunta nada.
      act(() => latest.seekToSentence(3, { play: true }))
      expect(player().seek).toHaveBeenCalledWith(29.85)
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.recording).toBe('playing')

      emit({ status: 'paused', time: 31 })
      expect(latest.recording).toBeNull()
    })

    it('a gravação começa com o vídeo tocando: o aviso aparece, sem pausar', () => {
      render()
      emit({ status: 'playing', time: 12 })
      expect(latest.recording).toBeNull()
      render({ mincerRecording: true })
      expect(latest.recording).toBe('playing')
      expect(player().pause).not.toHaveBeenCalled()
    })

    it('sem gravação, nada é perguntado', () => {
      render()
      emit({ status: 'ready' })
      act(() => latest.play())
      expect(player().play).toHaveBeenCalledTimes(1)
      expect(latest.recording).toBeNull()
    })
  })
})
