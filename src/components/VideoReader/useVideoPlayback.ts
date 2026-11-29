import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { VideoBook } from '../../types'
import { clearPageMarks, setPageMarks } from '../../lib/pageMarks'
import {
  isAdDuration,
  positionNow,
  type VideoPlayer,
  type VideoPlayerSnapshot,
  type VideoPlayerStatus,
} from '../../lib/videoPlayer'
import { msUntil, sentenceIndexAt } from '../../lib/videoSync'
import type { VideoFile, VideoTranscript } from '../../lib/videoTranscript'
import { createYoutubeFramePlayer } from '../../lib/youtubeFramePlayer'

// A reprodução do vídeo vista pelo leitor. Este hook é o único lugar que fala com
// o player.
export interface VideoPlayback {
  // 'offline' = sem internet ao abrir; 'blocked' = o dono não deixa embutir, e o
  // quadro não foi montado.
  status: VideoPlayerStatus | 'offline' | 'blocked'
  // Código do `onError` do player em 'unavailable'; null no tempo limite e fora dele.
  errorCode: number | null
  ad: boolean
  // Índice da frase que toca (ou a última que tocou); -1 antes da primeira.
  current: number
  // Velocidade que o player informa.
  rate: number
  // Modos de estudo, um de cada vez: parar no fim de cada frase, ou repetir a
  // frase até desligar.
  pauseAtEnd: boolean
  loop: boolean
  // No silêncio entre duas repetições do Loop: o vídeo está parado e volta a
  // tocar sozinho.
  gap: boolean
  // O Mincer está gravando o som do sistema. 'ask' = um play do app espera a
  // resposta do usuário; 'playing' = o vídeo toca sem ela (o play foi dado no
  // próprio player, ou a gravação começou com o vídeo tocando).
  recording: 'ask' | 'playing' | null
  positionNow(): number // segundos
  play(): void
  // 'translate': o próximo play recomeça do início da frase.
  pause(reason?: 'translate'): void
  toggle(): void
  seekToSentence(index: number, options: { play: boolean }): void
  // Frase anterior (-1) ou seguinte (1), tocando ou parado como estava.
  stepSentence(direction: 1 | -1): void
  // Volta ao começo da frase atual. Tocando, segue tocando; parado, toca a frase
  // uma vez e para no fim dela.
  replay(): void
  // Toca as frases first..last e para no fim.
  playRange(first: number, last: number): void
  // Toca as faixas [first, last] em sequência, com um silêncio entre elas, e para
  // no fim da última.
  playQueue(ranges: Array<[number, number]>): void
  togglePauseAtEnd(): void
  toggleLoop(): void
  setRate(rate: number): void
  // Respostas ao aviso da gravação. "Play anyway" vale até a gravação terminar.
  playAnyway(): void
  cancelPlay(): void
  retry(): void
}

interface VideoPlaybackInput {
  book: VideoBook
  // `null` enquanto o arquivo da transcrição carrega.
  file: VideoFile | null
  transcript: VideoTranscript | null
  // Onde o quadro do player é montado.
  frameRef: RefObject<HTMLDivElement | null>
  // A área da transcrição: as frases estão nela, e é ela que recebe o foco do
  // teclado de volta.
  areaRef: RefObject<HTMLDivElement | null>
  // O Mincer está gravando o som do sistema.
  mincerRecording: boolean
  // Grava a posição de retomada (segundos).
  onPosition: (seconds: number) => void
}

type StudyMode = 'off' | 'pauseAtEnd' | 'loop'

// Todo salto vai um pouco antes do começo da frase: o tempo da legenda costuma
// chegar um nada atrasado.
const SEEK_LEAD_SEC = 0.15
// Na legenda com tempo por bloco as palavras são interpoladas, e o fim da frase
// pode cair antes de ela acabar de ser dita: o fim a respeitar ganha esta margem.
const BLOCK_END_PAD_SEC = 0.25
// A pausa no fim da frase é agendada pelo relógio local, com esta folga: esperar
// a posição que o player informa deixaria vazar o começo da frase seguinte.
const STOP_EARLY_MS = 20
// Silêncio entre duas repetições do Loop, e entre duas faixas de `playQueue`.
const LOOP_GAP_MS = 700
// Ao reabrir, o vídeo fica parado um pouco antes do ponto salvo.
const RESUME_BACK_SEC = 2
const TICK_MS = 100
const CLOCK_TICK_MS = 250
const SAVE_EVERY_MS = 5000
// Depois de um salto, a posição que chega ainda pode ser a de antes: nada é lido
// neste prazo, e a posição longe do destino só volta a valer no prazo maior.
const JUMP_SETTLE_MS = 300
const JUMP_TIMEOUT_MS = 2000
const JUMP_NEAR_SEC = 1

// Um salto pedido ao player: o destino e o começo da frase (o destino fica um
// pouco antes dele).
interface Jump {
  target: number
  start: number
  sentAt: number
}

function awaitingJump(jump: Jump, time: number, now: number): boolean {
  const sinceSent = now - jump.sentAt
  if (sinceSent < JUMP_SETTLE_MS) return true
  return Math.abs(time - jump.target) > JUMP_NEAR_SEC && sinceSent < JUMP_TIMEOUT_MS
}

function roundPosition(seconds: number): number {
  return Math.round(seconds * 10) / 10
}

function isSounding(status: VideoPlayerStatus | undefined): boolean {
  return status === 'playing' || status === 'buffering'
}

export function useVideoPlayback({
  book,
  file,
  transcript,
  frameRef,
  areaRef,
  mincerRecording,
  onPosition,
}: VideoPlaybackInput): VideoPlayback {
  const [offline, setOffline] = useState(() => navigator.onLine === false)
  // "Try again" num vídeo marcado como não embutível: monta o quadro assim mesmo.
  const [forced, setForced] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [playerStatus, setPlayerStatus] = useState<VideoPlayerStatus>('loading')
  const [errorCode, setErrorCode] = useState<number | null>(null)
  const [ad, setAd] = useState(false)
  const [current, setCurrent] = useState(-1)
  const [rate, setRateShown] = useState(1)
  // Pause at end e Loop não são lembrados entre aberturas.
  const [mode, setMode] = useState<StudyMode>('off')
  const [gap, setGap] = useState(false)
  // Aviso da gravação: um play do app à espera da resposta, e a resposta
  // "Play anyway".
  const [asking, setAsking] = useState(false)
  const [allowed, setAllowed] = useState(false)

  const playerRef = useRef<VideoPlayer | null>(null)
  const snapshotRef = useRef<VideoPlayerSnapshot | null>(null)
  const currentRef = useRef(-1)
  const adRef = useRef(false)
  // A última posição em que se pode confiar: o ponto salvo ao abrir, o destino
  // de um salto, ou o que o player informou por último fora de um anúncio.
  const heldRef = useRef(book.resumeSec)
  const jumpRef = useRef<Jump | null>(null)
  // Frase de onde o próximo play recomeça (um salto pedido com o vídeo ainda
  // parado, a pausa da tradução, ou a pausa no silêncio do Loop).
  const pendingRef = useRef<number | null>(null)
  const savedRef = useRef(roundPosition(book.resumeSec))
  const modeRef = useRef<StudyMode>('off')
  // Faixa pedida por `playRange`: toca até o fim da última frase e para.
  const rangeRef = useRef<{ first: number; last: number } | null>(null)
  // As faixas pedidas por `playQueue` que tocam depois da atual.
  const queueRef = useRef<Array<[number, number]>>([])
  // O fim de frase já tratado (o da frase `index`): o play seguinte segue para a
  // próxima, sem parar de novo no mesmo fim. `halted` enquanto o vídeo não volta
  // a tocar depois da pausa pedida ali.
  const handledRef = useRef<{ index: number; halted: boolean } | null>(null)
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const allowedRef = useRef(false)

  const transcriptRef = useRef(transcript)
  transcriptRef.current = transcript
  const durationRef = useRef(book.totalPages)
  durationRef.current = book.totalPages
  const onPositionRef = useRef(onPosition)
  onPositionRef.current = onPosition
  const endPadRef = useRef(0)
  endPadRef.current = file?.source.timing === 'block' ? BLOCK_END_PAD_SEC : 0
  const recordingRef = useRef(mincerRecording)
  recordingRef.current = mincerRecording

  const blocked = file !== null && file.embeddable === false && !forced
  const wanted = file !== null && !offline && !blocked
  const status: VideoPlayback['status'] = offline ? 'offline' : blocked ? 'blocked' : playerStatus

  // Posição do vídeo. Num anúncio, logo depois de um salto, ou antes de o vídeo
  // começar, o que o player informa não é a posição do vídeo: vale a guardada.
  const readPosition = useCallback((): number => {
    const snapshot = snapshotRef.current
    if (!snapshot || adRef.current || pendingRef.current !== null) return heldRef.current
    const { status } = snapshot
    if (status !== 'playing' && status !== 'paused' && status !== 'buffering' && status !== 'ended') {
      return heldRef.current
    }
    const now = performance.now()
    const time = positionNow(snapshot, now)
    const jump = jumpRef.current
    if (jump && awaitingJump(jump, time, now)) return heldRef.current
    heldRef.current = time
    return time
  }, [])

  // Quem desiste da faixa pedida desiste também das que vinham depois dela.
  const dropRange = useCallback(() => {
    rangeRef.current = null
    queueRef.current = []
  }, [])

  const clearStop = useCallback(() => {
    if (stopTimerRef.current === null) return
    clearTimeout(stopTimerRef.current)
    stopTimerRef.current = null
  }, [])

  // Desfaz a volta agendada do Loop. Diz se havia uma.
  const cancelGap = useCallback((): boolean => {
    if (loopTimerRef.current === null) return false
    clearTimeout(loopTimerRef.current)
    loopTimerRef.current = null
    setGap(false)
    return true
  }, [])

  const showSentence = useCallback(
    (index: number) => {
      if (index === currentRef.current) return
      currentRef.current = index
      // Em outra frase, o fim tratado e a volta do Loop deixam de valer.
      handledRef.current = null
      cancelGap()
      setCurrent(index)
    },
    [cancelGap],
  )

  // Manda o player para o começo de uma frase.
  const jumpToSentence = useCallback(
    (index: number) => {
      const player = playerRef.current
      const sentence = transcriptRef.current?.sentences[index]
      if (!player || !sentence) return
      const target = Math.max(0, sentence.start - SEEK_LEAD_SEC)
      pendingRef.current = null
      heldRef.current = target
      jumpRef.current = { target, start: sentence.start, sentAt: performance.now() }
      // O fim agendado era o de antes do salto, e a frase vai ser ouvida de novo.
      clearStop()
      cancelGap()
      handledRef.current = null
      showSentence(index)
      player.seek(target)
    },
    [showSentence, clearStop, cancelGap],
  )

  // ─── Fim de frase ────────────────────────────────────────────────────────
  // A frase cujo fim é para respeitar: a última da faixa pedida, ou a que toca
  // com Pause at end ou Loop. -1 quando não há fim a respeitar.
  const stopIndex = useCallback((): number => {
    if (rangeRef.current) return rangeRef.current.last
    return modeRef.current === 'off' ? -1 : currentRef.current
  }, [])

  // O vídeo chegou ao fim da frase: para. No Loop, volta ao começo dela depois
  // de um silêncio.
  const reachEnd = useCallback(
    (index: number) => {
      stopTimerRef.current = null
      playerRef.current?.pause()
      handledRef.current = { index, halted: true }
      if (rangeRef.current) {
        rangeRef.current = null
        // A faixa seguinte da fila, depois do mesmo silêncio do Loop (o botão
        // continua mostrando a pausa, como no Loop).
        const next = queueRef.current.shift()
        if (!next) return
        setGap(true)
        loopTimerRef.current = setTimeout(() => {
          loopTimerRef.current = null
          setGap(false)
          // Num anúncio o player não é levado a lugar nenhum: a fila acaba aqui.
          if (adRef.current) {
            queueRef.current = []
            return
          }
          jumpToSentence(next[0])
          rangeRef.current = { first: next[0], last: next[1] }
          playerRef.current?.play()
        }, LOOP_GAP_MS)
        return
      }
      if (modeRef.current !== 'loop') return
      setGap(true)
      loopTimerRef.current = setTimeout(() => {
        loopTimerRef.current = null
        setGap(false)
        jumpToSentence(index)
        playerRef.current?.play()
      }, LOOP_GAP_MS)
    },
    [jumpToSentence],
  )

  // Agenda a pausa para o fim a respeitar, pela posição e pela velocidade de
  // agora. Refeito a cada posição que chega, a cada tique e a cada mudança de
  // modo: a previsão se corrige sozinha.
  const scheduleStop = useCallback(() => {
    clearStop()
    const snapshot = snapshotRef.current
    const sentences = transcriptRef.current?.sentences
    if (!snapshot || !sentences || snapshot.status !== 'playing' || adRef.current) return
    const index = stopIndex()
    const sentence = sentences[index]
    if (!sentence || index === handledRef.current?.index) return
    const now = performance.now()
    const jump = jumpRef.current
    // Logo depois de um salto, a posição que se tem ainda é a de antes dele.
    if (jump && awaitingJump(jump, positionNow(snapshot, now), now)) return
    const wait = msUntil(sentence.end + endPadRef.current, snapshot, now) - STOP_EARLY_MS
    stopTimerRef.current = setTimeout(() => reachEnd(index), Math.max(0, wait))
  }, [clearStop, stopIndex, reachEnd])

  // Leva a marca à frase da posição atual. Carregando, num anúncio ou logo
  // depois de um salto, a marca não anda.
  const syncSentence = useCallback(() => {
    const snapshot = snapshotRef.current
    const loaded = transcriptRef.current
    if (!snapshot || !loaded || adRef.current) return
    if (snapshot.status !== 'playing' && snapshot.status !== 'paused') return
    const now = performance.now()
    const time = positionNow(snapshot, now)
    const jump = jumpRef.current
    if (jump && awaitingJump(jump, time, now)) return
    heldRef.current = time
    if (jump) {
      // O salto cai um pouco antes do começo da frase: até chegar nele, a marca
      // fica na frase pedida.
      if (time < jump.start && jump.target - time <= JUMP_NEAR_SEC) return
      jumpRef.current = null
    }
    let index = sentenceIndexAt(loaded.starts, time, currentRef.current)
    // A frase com um fim a respeitar só deixa de ser a atual depois dele (a
    // margem do tempo por bloco cai no começo da seguinte), e continua sendo a
    // atual enquanto o vídeo está parado nesse fim: a pausa agendada erra por
    // pouco, e até o player confirmá-la o relógio local segue andando.
    const awaited = loaded.sentences[stopIndex()]
    const handled = handledRef.current
    if (awaited && index === awaited.index + 1 && time < awaited.end + endPadRef.current) index = awaited.index
    else if (handled?.halted && index === handled.index + 1) index = handled.index
    // O vídeo saiu da faixa pedida por conta própria (a barra do YouTube).
    const range = rangeRef.current
    if (range && (index < range.first || index > range.last)) dropRange()
    if (index === currentRef.current) return
    // O vídeo foi para outra frase por conta própria (a barra do YouTube): o
    // recomeço pedido deixa de valer.
    pendingRef.current = null
    showSentence(index)
  }, [showSentence, stopIndex, dropRange])

  const onSnapshot = useCallback(
    (snapshot: VideoPlayerSnapshot) => {
      const previous = snapshotRef.current
      snapshotRef.current = snapshot
      const isAd = isAdDuration(durationRef.current, snapshot.duration)
      if (isAd !== adRef.current) {
        adRef.current = isAd
        setAd(isAd)
      }
      const resumed = snapshot.status === 'playing' && previous?.status !== 'playing'
      if (resumed && handledRef.current) handledRef.current.halted = false
      // O play dado no próprio player também recomeça de onde o leitor pediu.
      if (resumed && !isAd && pendingRef.current !== null) jumpToSentence(pendingRef.current)
      syncSentence()
      scheduleStop()
      setPlayerStatus(snapshot.status)
      setErrorCode(snapshot.status === 'unavailable' ? snapshot.errorCode : null)
      setRateShown(snapshot.rate)
      // O vídeo já toca: não há mais pergunta a responder.
      if (snapshot.status === 'playing') setAsking(false)
    },
    [jumpToSentence, syncSentence, scheduleStop],
  )

  // ─── O player: montado com internet e num vídeo que se deixa embutir ─────
  useEffect(() => {
    const container = frameRef.current
    if (!wanted || !container) return
    const player = createYoutubeFramePlayer({
      videoId: book.videoId,
      startSec: Math.max(0, Math.floor(heldRef.current) - RESUME_BACK_SEC),
    })
    playerRef.current = player
    snapshotRef.current = player.snapshot()
    const unsubscribe = player.subscribe(onSnapshot)
    player.mount(container)
    return () => {
      // A última posição fica guardada para quem lê depois do player.
      heldRef.current = readPosition()
      unsubscribe()
      player.destroy()
      playerRef.current = null
      snapshotRef.current = null
      jumpRef.current = null
      handledRef.current = null
      clearStop()
      cancelGap()
    }
  }, [wanted, attempt, book.videoId, frameRef, onSnapshot, readPosition, clearStop, cancelGap])

  // Entre uma mensagem do player e a seguinte, o relógio local leva a marca e
  // refaz a previsão do fim da frase.
  useEffect(() => {
    if (playerStatus !== 'playing') return
    const timer = setInterval(() => {
      syncSentence()
      scheduleStop()
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [playerStatus, syncSentence, scheduleStop])

  // A frase do ponto salvo já aparece marcada ao abrir; as frases são refeitas
  // quando a língua do item muda, e a marca vai junto. Os índices guardados eram
  // das frases de antes: a frase de onde o play recomeça segue o tempo, e as
  // faixas pedidas caem.
  useEffect(() => {
    const index = transcript ? sentenceIndexAt(transcript.starts, readPosition(), -1) : -1
    if (pendingRef.current !== null) pendingRef.current = index >= 0 ? index : null
    handledRef.current = null
    dropRange()
    showSentence(index)
  }, [transcript, readPosition, showSentence, dropRange])

  // ─── Marca da frase que toca ─────────────────────────────────────────────
  // Por CSS Custom Highlight, sem tocar no DOM do texto: a seleção do usuário
  // não se desfaz. O parágrafo da frase leva `data-current`.
  useEffect(() => {
    const span = current >= 0 ? areaRef.current?.querySelector(`[data-s="${current}"]`) : null
    if (!span) {
      clearPageMarks('listen')
      return
    }
    const range = document.createRange()
    range.selectNodeContents(span)
    setPageMarks('listen', [range])
    const paragraph = span.closest('[data-p]')
    paragraph?.setAttribute('data-current', '')
    return () => paragraph?.removeAttribute('data-current')
  }, [current, transcript, areaRef])

  useEffect(() => () => clearPageMarks('listen'), [])

  // ─── Posição de retomada ─────────────────────────────────────────────────
  const savePosition = useCallback(() => {
    const seconds = roundPosition(readPosition())
    if (seconds === savedRef.current) return
    savedRef.current = seconds
    onPositionRef.current(seconds)
  }, [readPosition])

  // A cada 5 s enquanto toca e ao pausar.
  useEffect(() => {
    if (playerStatus === 'paused') savePosition()
    if (playerStatus !== 'playing') return
    const timer = setInterval(savePosition, SAVE_EVERY_MS)
    return () => clearInterval(timer)
  }, [playerStatus, savePosition])

  // Ao desmontar (o "← Library" e a troca de modo).
  useEffect(() => savePosition, [savePosition])

  // ─── Mincer gravando ─────────────────────────────────────────────────────
  // O som do vídeo iria parar na gravação: o play do app pergunta antes. Com o
  // vídeo já tocando, não há o que perguntar.
  const mayPlay = useCallback((): boolean => {
    if (!recordingRef.current || allowedRef.current || isSounding(snapshotRef.current?.status)) return true
    setAsking(true)
    return false
  }, [])

  // A gravação terminou: a pergunta e a resposta deixam de valer.
  useEffect(() => {
    if (mincerRecording) return
    allowedRef.current = false
    setAllowed(false)
    setAsking(false)
  }, [mincerRecording])

  // ─── Comandos ────────────────────────────────────────────────────────────
  const play = useCallback(() => {
    const player = playerRef.current
    const snapshot = snapshotRef.current
    if (!player || !snapshot || snapshot.status === 'loading' || snapshot.status === 'unavailable') return
    if (!mayPlay()) return
    cancelGap()
    // Num anúncio o player não é levado a lugar nenhum.
    if (pendingRef.current !== null && !adRef.current) jumpToSentence(pendingRef.current)
    player.play()
  }, [jumpToSentence, mayPlay, cancelGap])

  const pause = useCallback(
    (reason?: 'translate') => {
      // Quem pausa não quer mais a faixa pedida até o fim.
      dropRange()
      // No silêncio do Loop o vídeo já está parado: a pausa desfaz a volta, e o
      // próximo play recomeça a frase.
      const inGap = cancelGap()
      if ((reason === 'translate' || inGap) && currentRef.current >= 0) {
        heldRef.current = readPosition()
        pendingRef.current = currentRef.current
      }
      if (isSounding(snapshotRef.current?.status)) playerRef.current?.pause()
    },
    [readPosition, cancelGap, dropRange],
  )

  const toggle = useCallback(() => {
    if (isSounding(snapshotRef.current?.status) || loopTimerRef.current !== null) pause()
    else play()
  }, [pause, play])

  const seekToSentence = useCallback(
    (index: number, options: { play: boolean }) => {
      const sentence = transcriptRef.current?.sentences[index]
      // Num anúncio a transcrição espera o vídeo.
      if (!sentence || adRef.current) return
      dropRange()
      const player = playerRef.current
      const playerState = snapshotRef.current?.status
      const started = playerState === 'playing' || playerState === 'paused' || playerState === 'buffering'
      const canStart = player !== null && (started || playerState === 'ready' || playerState === 'ended')
      // Com o Mincer gravando, o vídeo vai à frase e o play espera a resposta.
      const playNow = options.play && canStart && mayPlay()
      if (player && (started || playNow)) {
        jumpToSentence(index)
        if (playNow) player.play()
        return
      }
      // Sem player, com ele carregando, ou parado antes de começar (um salto ali
      // faria o vídeo tocar): a frase fica marcada e o próximo play parte dela.
      jumpRef.current = null
      pendingRef.current = index
      heldRef.current = Math.max(0, sentence.start - SEEK_LEAD_SEC)
      showSentence(index)
    },
    [jumpToSentence, showSentence, mayPlay, dropRange],
  )

  const stepSentence = useCallback(
    (direction: 1 | -1) => {
      const count = transcriptRef.current?.sentences.length ?? 0
      // Depois da última frase não há para onde ir; antes da primeira, a
      // anterior é ela mesma.
      if (count === 0 || (direction > 0 && currentRef.current >= count - 1)) return
      const active = isSounding(snapshotRef.current?.status) || loopTimerRef.current !== null
      seekToSentence(Math.max(0, currentRef.current + direction), { play: active })
    },
    [seekToSentence],
  )

  const playRange = useCallback(
    (first: number, last: number) => {
      const sentences = transcriptRef.current?.sentences
      if (!sentences?.[first] || !sentences[last] || last < first || adRef.current) return
      seekToSentence(first, { play: true })
      rangeRef.current = { first, last }
    },
    [seekToSentence],
  )

  const playQueue = useCallback(
    (ranges: Array<[number, number]>) => {
      const sentences = transcriptRef.current?.sentences
      const valid = ranges.filter(([first, last]) => sentences?.[first] && sentences[last] && last >= first)
      if (valid.length === 0) return
      playRange(valid[0][0], valid[0][1])
      // Depois do `playRange`, que desfaz a fila de antes.
      if (rangeRef.current) queueRef.current = valid.slice(1)
    },
    [playRange],
  )

  // Com o vídeo tocando (ou no silêncio do Loop), a frase recomeça e o vídeo
  // segue. Parado, a frase toca uma vez e o vídeo para no fim dela, como estava;
  // tocando só até o fim de uma faixa pedida, ele também estava parado antes
  // dela. Com o Loop ligado, é ele que decide o que acontece no fim da frase.
  const replay = useCallback(() => {
    const index = currentRef.current
    if (index < 0) return
    const active = isSounding(snapshotRef.current?.status) || loopTimerRef.current !== null
    if ((active && rangeRef.current === null) || modeRef.current === 'loop') seekToSentence(index, { play: true })
    else playRange(index, index)
  }, [seekToSentence, playRange])

  const changeMode = useCallback(
    (next: StudyMode) => {
      modeRef.current = next
      setMode(next)
      // A volta agendada era do Loop de antes; o fim a respeitar mudou.
      cancelGap()
      scheduleStop()
    },
    [cancelGap, scheduleStop],
  )

  const togglePauseAtEnd = useCallback(
    () => changeMode(modeRef.current === 'pauseAtEnd' ? 'off' : 'pauseAtEnd'),
    [changeMode],
  )

  const toggleLoop = useCallback(() => changeMode(modeRef.current === 'loop' ? 'off' : 'loop'), [changeMode])

  // A velocidade mostrada é a que o player informar de volta.
  const setRate = useCallback((next: number) => playerRef.current?.setRate(next), [])

  const playAnyway = useCallback(() => {
    allowedRef.current = true
    setAllowed(true)
    setAsking(false)
    play()
  }, [play])

  // Quem desiste do play desiste também da faixa que ele ia tocar.
  const cancelPlay = useCallback(() => {
    dropRange()
    setAsking(false)
  }, [dropRange])

  const retry = useCallback(() => {
    setOffline(navigator.onLine === false)
    setForced(true)
    adRef.current = false
    setAd(false)
    setPlayerStatus('loading')
    setErrorCode(null)
    setRateShown(1)
    setAsking(false)
    setAttempt((n) => n + 1)
  }, [])

  // ─── Foco ────────────────────────────────────────────────────────────────
  // Um clique no player leva o foco do teclado para dentro do quadro, e as
  // teclas deixam de chegar ao app. A janela perde o foco nesse momento: tirar o
  // foco do quadro e devolvê-lo à janela conserta, e o clique continua valendo
  // no player (conferido no WebView2 do app).
  useEffect(() => {
    const onBlur = () => {
      // No tique seguinte, quando o quadro já é o elemento com foco.
      window.setTimeout(() => {
        const active = document.activeElement
        if (!active || active.tagName !== 'IFRAME' || !frameRef.current?.contains(active)) return
        playerRef.current?.blur()
        window.focus()
        areaRef.current?.focus({ preventScroll: true })
      }, 0)
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [frameRef, areaRef])

  // ─── Modal ───────────────────────────────────────────────────────────────
  // Um modal pausa o vídeo antes de abrir: nada cobre um player tocando. Todo
  // modal do app leva `aria-modal="true"`.
  useEffect(() => {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          if (node.matches('[aria-modal="true"]') || node.querySelector('[aria-modal="true"]')) {
            pause()
            return
          }
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [pause])

  // ─── Janela escondida ────────────────────────────────────────────────────
  // Na bandeja (o X só esconde a janela) ou minimizada, o vídeo não segue
  // tocando sem player à vista: pausa, guarda a posição e não volta sozinho.
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) return
      pause()
      savePosition()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [pause, savePosition])

  const sounding = status === 'playing' || status === 'buffering' || gap
  const recording: VideoPlayback['recording'] = !mincerRecording
    ? null
    : asking
      ? 'ask'
      : sounding && !allowed
        ? 'playing'
        : null

  return useMemo(
    () => ({
      status,
      errorCode,
      ad,
      current,
      rate,
      pauseAtEnd: mode === 'pauseAtEnd',
      loop: mode === 'loop',
      gap,
      recording,
      positionNow: readPosition,
      play,
      pause,
      toggle,
      seekToSentence,
      stepSentence,
      replay,
      playRange,
      playQueue,
      togglePauseAtEnd,
      toggleLoop,
      setRate,
      playAnyway,
      cancelPlay,
      retry,
    }),
    [
      status,
      errorCode,
      ad,
      current,
      rate,
      mode,
      gap,
      recording,
      readPosition,
      play,
      pause,
      toggle,
      seekToSentence,
      stepSentence,
      replay,
      playRange,
      playQueue,
      togglePauseAtEnd,
      toggleLoop,
      setRate,
      playAnyway,
      cancelPlay,
      retry,
    ],
  )
}

// A posição em segundos inteiros, para quem mostra o relógio: só o componente
// que a usa se atualiza, sem re-renderizar o leitor a cada tique.
export function usePlaybackSeconds(playback: VideoPlayback): number {
  const { positionNow: read } = playback
  const [seconds, setSeconds] = useState(() => Math.floor(read()))
  useEffect(() => {
    const update = () => setSeconds(Math.floor(read()))
    update()
    const timer = setInterval(update, CLOCK_TICK_MS)
    return () => clearInterval(timer)
  }, [read])
  return seconds
}
