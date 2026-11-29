import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoPlayer, VideoPlayerSnapshot } from './videoPlayer'
import {
  CAPTIONS_REPEAT_MS,
  PLAYER_ORIGIN,
  PLAYER_TIMEOUT_MS,
  createYoutubeFramePlayer,
  embedUrl,
  parsePlayerMessage,
  playerCommand,
} from './youtubeFramePlayer'

// Ids inventados. Nenhum teste carrega o quadro de verdade: o <iframe> é trocado
// por um elemento de mentira, e as mensagens do player são simuladas.
const ID = 'EXAMPLEID01'

describe('embedUrl', () => {
  it('o endereço do quadro, com a origem da página e sem autoplay', () => {
    expect(embedUrl({ videoId: ID, startSec: 0 }, 'http://tauri.localhost')).toBe(
      `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1&origin=http%3A%2F%2Ftauri.localhost&playsinline=1&rel=0&disablekb=1`,
    )
    expect(embedUrl({ videoId: ID, startSec: 0 }, 'http://localhost:1420')).toContain(
      'origin=http%3A%2F%2Flocalhost%3A1420',
    )
  })

  it('o ponto de partida entra em segundos inteiros, e só quando passa de zero', () => {
    expect(embedUrl({ videoId: ID, startSec: 118.7 }, 'http://tauri.localhost')).toMatch(/&disablekb=1&start=118$/)
    expect(embedUrl({ videoId: ID, startSec: 0.6 }, 'http://tauri.localhost')).not.toContain('start=')
  })
})

describe('parsePlayerMessage', () => {
  const text = (body: unknown) => JSON.stringify(body)

  it('onReady', () => {
    expect(parsePlayerMessage(text({ event: 'onReady', info: null, id: 'w1', channel: 'widget' }))).toEqual({
      type: 'ready',
    })
  })

  it('infoDelivery: posição, velocidade, duração e estado, só os que vieram', () => {
    expect(
      parsePlayerMessage(
        text({
          event: 'infoDelivery',
          info: { currentTime: 47.25, playbackRate: 0.75, duration: 162, playerState: 1, videoLoadedFraction: 0.4 },
          id: 'w1',
          channel: 'widget',
        }),
      ),
    ).toEqual({ type: 'info', time: 47.25, rate: 0.75, duration: 162, state: 1 })
    expect(
      parsePlayerMessage(text({ event: 'infoDelivery', info: { currentTime: 48 }, channel: 'widget' })),
    ).toEqual({ type: 'info', time: 48, rate: undefined, duration: undefined, state: undefined })
    // Campo com tipo errado fica de fora.
    expect(
      parsePlayerMessage(text({ event: 'infoDelivery', info: { currentTime: '48', duration: null }, channel: 'widget' })),
    ).toEqual({ type: 'info', time: undefined, rate: undefined, duration: undefined, state: undefined })
    expect(parsePlayerMessage(text({ event: 'infoDelivery', info: null, channel: 'widget' }))).toBeNull()
  })

  it('onStateChange e onError', () => {
    expect(parsePlayerMessage(text({ event: 'onStateChange', info: 2, channel: 'widget' }))).toEqual({
      type: 'state',
      state: 2,
    })
    expect(parsePlayerMessage(text({ event: 'onError', info: 150, channel: 'widget' }))).toEqual({
      type: 'error',
      code: 150,
    })
    expect(parsePlayerMessage(text({ event: 'onStateChange', info: null, channel: 'widget' }))).toBeNull()
    expect(parsePlayerMessage(text({ event: 'onError', channel: 'widget' }))).toBeNull()
  })

  it('aceita a mensagem já como objeto', () => {
    expect(parsePlayerMessage({ event: 'onStateChange', info: 1, channel: 'widget' })).toEqual({
      type: 'state',
      state: 1,
    })
  })

  it('o que não é do player dá null: texto que não é JSON, outro canal, outro evento, outros tipos', () => {
    expect(parsePlayerMessage('not json')).toBeNull()
    expect(parsePlayerMessage(text({ event: 'onReady', channel: 'another' }))).toBeNull()
    expect(parsePlayerMessage({ event: 'onReady', channel: 'another' })).toBeNull()
    expect(parsePlayerMessage(text({ event: 'initialDelivery', info: { currentTime: 3 }, channel: 'widget' }))).toBeNull()
    expect(parsePlayerMessage(text('onReady'))).toBeNull()
    expect(parsePlayerMessage(null)).toBeNull()
    expect(parsePlayerMessage(42)).toBeNull()
  })
})

describe('playerCommand', () => {
  it('o comando no texto que o quadro espera', () => {
    expect(JSON.parse(playerCommand('seekTo', [47.85, true], 'w1'))).toEqual({
      event: 'command',
      func: 'seekTo',
      args: [47.85, true],
      id: 'w1',
      channel: 'widget',
    })
  })
})

describe('createYoutubeFramePlayer', () => {
  type FakeFrame = HTMLElement & { contentWindow: { postMessage: ReturnType<typeof vi.fn> } }

  let container: HTMLDivElement
  let frame: FakeFrame
  let player: VideoPlayer
  let seen: VideoPlayerSnapshot[]

  // O que o player mandou ao quadro, já lido.
  const posted = () => frame.contentWindow.postMessage.mock.calls.map(([body]) => JSON.parse(body as string))

  // Uma mensagem chegando do quadro (ou de outro lugar).
  function receive(body: unknown, from: { origin?: string; source?: unknown } = {}) {
    const event = new MessageEvent('message', { data: JSON.stringify(body) })
    Object.defineProperty(event, 'origin', { value: from.origin ?? PLAYER_ORIGIN })
    Object.defineProperty(event, 'source', { value: 'source' in from ? from.source : frame.contentWindow })
    window.dispatchEvent(event)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'iframe') return createElement(tag)
      frame = Object.assign(createElement('div'), { contentWindow: { postMessage: vi.fn() } }) as FakeFrame
      return frame
    }) as typeof document.createElement)
    container = document.createElement('div')
    document.body.appendChild(container)
    player = createYoutubeFramePlayer({ videoId: ID, startSec: 118 })
    seen = []
    player.subscribe((snapshot) => seen.push(snapshot))
    player.mount(container)
  })

  afterEach(() => {
    player.destroy()
    container.remove()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('monta o quadro com o endereço e os atributos combinados', () => {
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild).toBe(frame)
    expect(frame.getAttribute('src')).toBe(embedUrl({ videoId: ID, startSec: 118 }, location.origin))
    expect(frame.getAttribute('src')).not.toContain('autoplay')
    expect(frame.getAttribute('allow')).toBe('autoplay; encrypted-media; fullscreen')
    expect(frame.hasAttribute('allowfullscreen')).toBe(true)
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')
    expect(frame.getAttribute('sandbox')).toBe(
      'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox',
    )
    expect(frame.getAttribute('title')).toBe('YouTube video player')
    // Antes de o player dizer a posição, vale o ponto em que o vídeo foi pedido.
    expect(player.snapshot()).toEqual({
      status: 'loading',
      time: 118,
      receivedAt: 0,
      rate: 1,
      duration: 0,
      errorCode: null,
    })
  })

  it('aperto de mão: repete "listening" a cada 250 ms, só para o domínio do player, até a primeira mensagem', () => {
    vi.advanceTimersByTime(760)
    expect(posted()).toHaveLength(3)
    expect(posted()[0]).toMatchObject({ event: 'listening', channel: 'widget' })
    expect(typeof posted()[0].id).toBe('string')
    for (const call of frame.contentWindow.postMessage.mock.calls) expect(call[1]).toBe(PLAYER_ORIGIN)

    // A primeira mensagem fecha o aperto de mão, e o player recebe o pedido dos
    // eventos que só manda a quem pede (troca de estado e erro), uma vez só.
    receive({ event: 'initialDelivery', info: {}, channel: 'widget' })
    receive({ event: 'infoDelivery', info: { videoLoadedFraction: 0 }, channel: 'widget' })
    vi.advanceTimersByTime(1000)
    expect(posted()).toHaveLength(5)
    expect(posted().slice(3)).toEqual([
      { event: 'command', func: 'addEventListener', args: ['onStateChange'], id: posted()[0].id, channel: 'widget' },
      { event: 'command', func: 'addEventListener', args: ['onError'], id: posted()[0].id, channel: 'widget' },
    ])
    // Só o aperto de mão chegou: o player ainda não disse que está pronto.
    expect(player.snapshot().status).toBe('loading')
  })

  it('ignora mensagem de outra origem ou de outra janela', () => {
    receive({ event: 'onReady', channel: 'widget' }, { origin: 'https://example.com' })
    receive({ event: 'onReady', channel: 'widget' }, { source: window })
    expect(player.snapshot().status).toBe('loading')
    expect(seen).toEqual([])
    // O aperto de mão continua.
    vi.advanceTimersByTime(260)
    expect(posted()).toHaveLength(1)
  })

  it('pronto, tocando, pausado, carregando e fim, pelas mensagens do player', () => {
    receive({ event: 'onReady', info: null, channel: 'widget' })
    expect(player.snapshot().status).toBe('ready')

    vi.spyOn(performance, 'now').mockReturnValue(5000)
    receive({
      event: 'infoDelivery',
      info: { currentTime: 118.4, playbackRate: 1, duration: 162, playerState: 1 },
      channel: 'widget',
    })
    expect(player.snapshot()).toEqual({
      status: 'playing',
      time: 118.4,
      receivedAt: 5000,
      rate: 1,
      duration: 162,
      errorCode: null,
    })

    receive({ event: 'onStateChange', info: 2, channel: 'widget' })
    expect(player.snapshot().status).toBe('paused')
    receive({ event: 'onStateChange', info: 3, channel: 'widget' })
    expect(player.snapshot().status).toBe('buffering')
    receive({ event: 'onStateChange', info: 0, channel: 'widget' })
    expect(player.snapshot().status).toBe('ended')
    receive({ event: 'onStateChange', info: 5, channel: 'widget' })
    expect(player.snapshot().status).toBe('ready')
    receive({ event: 'infoDelivery', info: { playerState: -1 }, channel: 'widget' })
    expect(player.snapshot().status).toBe('ready')
    // A posição e a hora dela só mudam quando a mensagem traz a posição.
    expect(player.snapshot()).toMatchObject({ time: 118.4, receivedAt: 5000 })
  })

  it('voltando a tocar sem dizer a posição, a última informada vale a partir de agora', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000)
    receive({ event: 'infoDelivery', info: { currentTime: 50, playerState: 2 }, channel: 'widget' })
    expect(player.snapshot()).toMatchObject({ status: 'paused', time: 50, receivedAt: 5000 })

    // Trinta segundos parado: o tempo de espera não entra na posição.
    now.mockReturnValue(35000)
    receive({ event: 'onStateChange', info: 1, channel: 'widget' })
    expect(player.snapshot()).toMatchObject({ status: 'playing', time: 50, receivedAt: 35000 })

    // Tocando, só uma posição nova muda a hora dela.
    now.mockReturnValue(35100)
    receive({ event: 'infoDelivery', info: { playerState: 1 }, channel: 'widget' })
    expect(player.snapshot()).toMatchObject({ time: 50, receivedAt: 35000 })
    now.mockReturnValue(35260)
    receive({ event: 'infoDelivery', info: { currentTime: 50.26 }, channel: 'widget' })
    expect(player.snapshot()).toMatchObject({ time: 50.26, receivedAt: 35260 })
  })

  it('mensagem só com campos que o leitor não usa não avisa ninguém', () => {
    receive({ event: 'onReady', channel: 'widget' })
    const before = seen.length
    receive({ event: 'infoDelivery', info: { videoLoadedFraction: 0.5 }, channel: 'widget' })
    receive({ event: 'onStateChange', info: 99, channel: 'widget' })
    expect(seen).toHaveLength(before)
  })

  it('erro do player: indisponível, com o código, e não volta', () => {
    receive({ event: 'onReady', channel: 'widget' })
    receive({ event: 'onError', info: 150, channel: 'widget' })
    expect(player.snapshot()).toMatchObject({ status: 'unavailable', errorCode: 150 })
    receive({ event: 'onStateChange', info: 1, channel: 'widget' })
    expect(player.snapshot().status).toBe('unavailable')
  })

  it('tempo limite: sem ficar pronto em 10 s, indisponível sem código, e o aperto de mão para', () => {
    vi.advanceTimersByTime(PLAYER_TIMEOUT_MS - 1)
    expect(player.snapshot().status).toBe('loading')
    vi.advanceTimersByTime(1)
    expect(player.snapshot()).toMatchObject({ status: 'unavailable', errorCode: null })
    const sent = posted().length
    vi.advanceTimersByTime(2000)
    expect(posted()).toHaveLength(sent)
  })

  it('pronto antes do prazo: o tempo limite não dispara', () => {
    receive({ event: 'onReady', channel: 'widget' })
    vi.advanceTimersByTime(PLAYER_TIMEOUT_MS * 2)
    expect(player.snapshot().status).toBe('ready')
  })

  it('comandos: tocar, pausar, saltar e velocidade', () => {
    receive({ event: 'onReady', channel: 'widget' })
    frame.contentWindow.postMessage.mockClear()
    player.play()
    player.pause()
    player.seek(47.85)
    player.setRate(0.75)
    expect(posted().map(({ event, func, args, channel }) => ({ event, func, args, channel }))).toEqual([
      { event: 'command', func: 'playVideo', args: [], channel: 'widget' },
      { event: 'command', func: 'pauseVideo', args: [], channel: 'widget' },
      { event: 'command', func: 'seekTo', args: [47.85, true], channel: 'widget' },
      { event: 'command', func: 'setPlaybackRate', args: [0.75], channel: 'widget' },
    ])
    for (const call of frame.contentWindow.postMessage.mock.calls) expect(call[1]).toBe(PLAYER_ORIGIN)
  })

  describe('legenda do próprio YouTube', () => {
    const captionCommands = () => posted().filter((message) => message.func === 'unloadModule')

    it('é desligada quando o vídeo toca pela primeira vez, e mais uma vez pouco depois', () => {
      receive({ event: 'onReady', channel: 'widget' })
      receive({ event: 'onStateChange', info: 3, channel: 'widget' })
      vi.advanceTimersByTime(5000)
      // Parado ou carregando, nada é pedido.
      expect(captionCommands()).toEqual([])

      receive({ event: 'onStateChange', info: 1, channel: 'widget' })
      expect(captionCommands()).toEqual([
        { event: 'command', func: 'unloadModule', args: ['captions'], id: posted()[0].id, channel: 'widget' },
      ])
      vi.advanceTimersByTime(CAPTIONS_REPEAT_MS - 1)
      expect(captionCommands()).toHaveLength(1)
      vi.advanceTimersByTime(1)
      expect(captionCommands()).toHaveLength(2)
      expect(captionCommands()[1]).toMatchObject({ func: 'unloadModule', args: ['captions'] })
      for (const call of frame.contentWindow.postMessage.mock.calls) expect(call[1]).toBe(PLAYER_ORIGIN)
    })

    it('depois disso não é mais pedida nesta carga: quem a religa no player fica com ela', () => {
      receive({ event: 'infoDelivery', info: { currentTime: 118.4, playerState: 1 }, channel: 'widget' })
      vi.advanceTimersByTime(CAPTIONS_REPEAT_MS)
      expect(captionCommands()).toHaveLength(2)

      // Posições novas, pausa, espera e volta a tocar: nenhum pedido a mais.
      receive({ event: 'infoDelivery', info: { currentTime: 120 }, channel: 'widget' })
      receive({ event: 'onStateChange', info: 2, channel: 'widget' })
      receive({ event: 'onStateChange', info: 1, channel: 'widget' })
      receive({ event: 'onStateChange', info: 3, channel: 'widget' })
      receive({ event: 'infoDelivery', info: { currentTime: 150, playerState: 1 }, channel: 'widget' })
      vi.advanceTimersByTime(60000)
      expect(captionCommands()).toHaveLength(2)
    })

    it('pausar antes da repetição não a cancela, nem pede uma terceira vez', () => {
      receive({ event: 'onStateChange', info: 1, channel: 'widget' })
      receive({ event: 'onStateChange', info: 2, channel: 'widget' })
      receive({ event: 'onStateChange', info: 1, channel: 'widget' })
      vi.advanceTimersByTime(CAPTIONS_REPEAT_MS)
      expect(captionCommands()).toHaveLength(2)
    })

    it('destroy antes da repetição: ela não é mandada', () => {
      receive({ event: 'onStateChange', info: 1, channel: 'widget' })
      expect(captionCommands()).toHaveLength(1)
      player.destroy()
      vi.advanceTimersByTime(CAPTIONS_REPEAT_MS * 2)
      expect(captionCommands()).toHaveLength(1)
    })
  })

  it('quem cancela a assinatura deixa de ser avisado', () => {
    const listener = vi.fn()
    const unsubscribe = player.subscribe(listener)
    receive({ event: 'onReady', channel: 'widget' })
    unsubscribe()
    receive({ event: 'onStateChange', info: 1, channel: 'widget' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('destroy tira o quadro, as mensagens e os temporizadores', () => {
    player.destroy()
    expect(container.children).toHaveLength(0)
    vi.advanceTimersByTime(PLAYER_TIMEOUT_MS * 2)
    expect(posted()).toEqual([])
    receive({ event: 'onReady', channel: 'widget' })
    expect(player.snapshot().status).toBe('loading')
    expect(seen).toEqual([])
  })
})
