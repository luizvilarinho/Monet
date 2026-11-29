// Player do YouTube num quadro, controlado só por mensagens (`postMessage`), sem
// script remoto: o CSP do app só precisa do domínio em `frame-src`. O formato
// das mensagens é o que o script oficial do YouTube usa por baixo e não está na
// documentação; se mudar, outra fábrica com a interface de `videoPlayer.ts`
// substitui esta.
//
// A conversa: a página repete "listening" até o quadro responder; a partir daí o
// player manda `infoDelivery` (só os campos que mudaram) e `onReady` por conta
// própria, e `onStateChange` e `onError` a quem os pede com `addEventListener`.
//
// A legenda do próprio YouTube nasce ligada, na língua do sistema: seria uma
// tradução escrita sobre o vídeo o tempo todo. O player a desliga uma vez por
// carga, quando o vídeo começa a tocar; quem quiser a religa pelo botão do
// próprio player, e daí em diante vale a escolha.
import type { VideoPlayer, VideoPlayerOptions, VideoPlayerSnapshot, VideoPlayerStatus } from './videoPlayer'

export const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com'
// Sem sair de 'loading' neste prazo, o vídeo é dado como indisponível: um id que
// não existe não devolve evento nenhum, nem de erro.
export const PLAYER_TIMEOUT_MS = 10000
// O módulo de legendas pode carregar um pouco depois de o vídeo começar: o
// pedido para desligá-lo é repetido uma vez, passado este tempo.
export const CAPTIONS_REPEAT_MS = 1500

const LISTENING_INTERVAL_MS = 250
const CHANNEL = 'widget'
// O que o player só manda a quem pede (a posição e o "pronto" vêm sem pedir).
const SUBSCRIBED_EVENTS = ['onStateChange', 'onError']
const FRAME_ALLOW = 'autoplay; encrypted-media; fullscreen'
const FRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox'

// Estado do player (número do YouTube) → status. -1 é "não começou" e 5 é
// "vídeo pronto para tocar".
const STATUS_BY_STATE: Partial<Record<number, VideoPlayerStatus>> = {
  [-1]: 'ready',
  5: 'ready',
  1: 'playing',
  2: 'paused',
  3: 'buffering',
  0: 'ended',
}

// Endereço do quadro. Sem `autoplay`: nada toca sozinho. O `origin` tem de ser o
// da página (quem chama passa `location.origin`): com outro valor o player não
// manda mensagem nenhuma. `disablekb` tira as teclas do próprio YouTube.
export function embedUrl(options: VideoPlayerOptions, origin: string): string {
  const start = Math.floor(options.startSec)
  return (
    `${PLAYER_ORIGIN}/embed/${encodeURIComponent(options.videoId)}` +
    `?enablejsapi=1&origin=${encodeURIComponent(origin)}&playsinline=1&rel=0&disablekb=1` +
    (start > 0 ? `&start=${start}` : '')
  )
}

// O que o leitor usa das mensagens do player.
export type PlayerEvent =
  | { type: 'ready' }
  | { type: 'info'; time?: number; rate?: number; duration?: number; state?: number }
  | { type: 'state'; state: number }
  | { type: 'error'; code: number }

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

// Lê uma mensagem do quadro (texto JSON). `null` no que não é do player ou não
// interessa. O `infoDelivery` só traz os campos que mudaram.
export function parsePlayerMessage(data: unknown): PlayerEvent | null {
  let message: unknown = data
  if (typeof data === 'string') {
    try {
      message = JSON.parse(data)
    } catch {
      return null
    }
  }
  if (!message || typeof message !== 'object') return null
  const { event, info, channel } = message as { event?: unknown; info?: unknown; channel?: unknown }
  // A origem e a janela de quem mandou já foram conferidas: o canal só separa as
  // mensagens do player de outras do mesmo quadro.
  if (channel !== undefined && channel !== CHANNEL) return null

  switch (event) {
    case 'onReady':
      return { type: 'ready' }
    case 'infoDelivery': {
      if (!info || typeof info !== 'object') return null
      const fields = info as Record<string, unknown>
      return {
        type: 'info',
        time: finiteNumber(fields.currentTime),
        rate: finiteNumber(fields.playbackRate),
        duration: finiteNumber(fields.duration),
        state: finiteNumber(fields.playerState),
      }
    }
    case 'onStateChange': {
      const state = finiteNumber(info)
      return state === undefined ? null : { type: 'state', state }
    }
    case 'onError': {
      const code = finiteNumber(info)
      return code === undefined ? null : { type: 'error', code }
    }
    default:
      return null
  }
}

function widgetMessage(body: Record<string, unknown>, widgetId: string): string {
  return JSON.stringify({ ...body, id: widgetId, channel: CHANNEL })
}

// Um comando do player, no texto que o quadro espera.
export function playerCommand(func: string, args: unknown[], widgetId: string): string {
  return widgetMessage({ event: 'command', func, args }, widgetId)
}

export function createYoutubeFramePlayer(options: VideoPlayerOptions): VideoPlayer {
  const widgetId = crypto.randomUUID()
  const listeners = new Set<(snapshot: VideoPlayerSnapshot) => void>()
  let snapshot: VideoPlayerSnapshot = {
    status: 'loading',
    // Até o player informar a primeira posição, vale o ponto em que o vídeo foi
    // pedido.
    time: Math.max(0, Math.floor(options.startSec)),
    receivedAt: 0,
    rate: 1,
    duration: 0,
    errorCode: null,
  }
  let frame: HTMLIFrameElement | null = null
  let handshakeTimer: ReturnType<typeof setInterval> | null = null
  let loadTimer: ReturnType<typeof setTimeout> | null = null
  let captionsTimer: ReturnType<typeof setTimeout> | null = null
  let captionsHidden = false

  function stopHandshake() {
    if (handshakeTimer === null) return
    clearInterval(handshakeTimer)
    handshakeTimer = null
  }

  function stopLoadTimer() {
    if (loadTimer === null) return
    clearTimeout(loadTimer)
    loadTimer = null
  }

  function update(patch: Partial<VideoPlayerSnapshot>) {
    // Fora de 'playing' a posição não anda, e o player não a repete quando o
    // vídeo volta a tocar: a última informada passa a valer a partir de agora
    // (sem isso, o tempo parado entraria na conta de quem calcula a posição).
    const resumed = patch.status === 'playing' && snapshot.status !== 'playing' && patch.time === undefined
    snapshot = { ...snapshot, ...patch, ...(resumed ? { receivedAt: performance.now() } : {}) }
    if (snapshot.status !== 'loading') stopLoadTimer()
    if (snapshot.status === 'playing') hideCaptionsOnce()
    for (const listener of [...listeners]) listener(snapshot)
  }

  function post(message: string) {
    frame?.contentWindow?.postMessage(message, PLAYER_ORIGIN)
  }

  function command(func: string, args: unknown[]) {
    post(playerCommand(func, args, widgetId))
  }

  // Na primeira vez que o vídeo toca, e mais uma vez pouco depois. Nunca mais
  // nesta carga: religar a legenda pelo botão do player é uma escolha do usuário.
  function hideCaptionsOnce() {
    if (captionsHidden) return
    captionsHidden = true
    const hide = () => command('unloadModule', ['captions'])
    hide()
    captionsTimer = setTimeout(hide, CAPTIONS_REPEAT_MS)
  }

  function onMessage(event: MessageEvent) {
    if (!frame || event.origin !== PLAYER_ORIGIN || event.source !== frame.contentWindow) return
    // A primeira mensagem fecha o aperto de mão: o player já ouve, e é a hora de
    // pedir os eventos.
    if (handshakeTimer !== null) {
      stopHandshake()
      for (const name of SUBSCRIBED_EVENTS) command('addEventListener', [name])
    }
    // Depois de um erro o player não volta: só um quadro novo.
    if (snapshot.status === 'unavailable') return
    const parsed = parsePlayerMessage(event.data)
    if (!parsed) return

    switch (parsed.type) {
      case 'ready':
        if (snapshot.status === 'loading') update({ status: 'ready' })
        break
      case 'info': {
        const patch: Partial<VideoPlayerSnapshot> = {}
        if (parsed.time !== undefined) {
          patch.time = parsed.time
          patch.receivedAt = performance.now()
        }
        if (parsed.rate !== undefined) patch.rate = parsed.rate
        if (parsed.duration !== undefined) patch.duration = parsed.duration
        const status = parsed.state === undefined ? undefined : STATUS_BY_STATE[parsed.state]
        if (status) patch.status = status
        // Uma mensagem só com campos que o leitor não usa não avisa ninguém.
        if (Object.keys(patch).length > 0) update(patch)
        break
      }
      case 'state': {
        const status = STATUS_BY_STATE[parsed.state]
        if (status) update({ status })
        break
      }
      case 'error':
        update({ status: 'unavailable', errorCode: parsed.code })
        break
    }
  }

  return {
    mount(container) {
      if (frame) return
      const element = document.createElement('iframe')
      // Os atributos entram antes do endereço: o `sandbox` só vale para o que
      // carrega depois dele.
      element.setAttribute('title', 'YouTube video player')
      element.setAttribute('allow', FRAME_ALLOW)
      element.setAttribute('allowfullscreen', '')
      element.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
      element.setAttribute('sandbox', FRAME_SANDBOX)
      element.style.cssText = 'display:block;width:100%;height:100%;border:0'
      element.setAttribute('src', embedUrl(options, location.origin))
      frame = element
      window.addEventListener('message', onMessage)
      container.appendChild(element)

      // Aperto de mão: o player só começa a falar depois de ouvir "listening", e
      // o quadro pode demorar a carregar, então o aviso se repete até a primeira
      // mensagem chegar.
      const listening = widgetMessage({ event: 'listening' }, widgetId)
      handshakeTimer = setInterval(() => post(listening), LISTENING_INTERVAL_MS)
      loadTimer = setTimeout(() => {
        stopHandshake()
        update({ status: 'unavailable', errorCode: null })
      }, PLAYER_TIMEOUT_MS)
    },
    destroy() {
      stopHandshake()
      stopLoadTimer()
      if (captionsTimer !== null) clearTimeout(captionsTimer)
      window.removeEventListener('message', onMessage)
      frame?.remove()
      frame = null
      listeners.clear()
    },
    play: () => command('playVideo', []),
    pause: () => command('pauseVideo', []),
    seek: (seconds) => command('seekTo', [seconds, true]),
    setRate: (rate) => command('setPlaybackRate', [rate]),
    blur: () => frame?.blur(),
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
