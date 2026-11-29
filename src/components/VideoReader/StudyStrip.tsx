import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  Check,
  CircleNotch,
  DotsThree,
  Eye,
  Pause,
  PauseCircle,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
} from '@phosphor-icons/react'
import { RATES } from '../../lib/videoSync'
import { formatClock, sourceLine, type VideoFile } from '../../lib/videoTranscript'
import { usePlaybackSeconds, type VideoPlayback } from './useVideoPlayback'
import styles from './VideoReader.module.css'

// Menu aberto na faixa: o de velocidade ou o "⋯" (com as opções ou com a lista
// de atalhos).
export type StudyMenu = 'speed' | 'more' | 'keys'

interface StudyStripProps {
  playback: VideoPlayback
  durationSec: number
  // `null` enquanto o arquivo da transcrição carrega.
  file: VideoFile | null
  // Coluna estreita: os botões de modo ficam só com o ícone, e o relógio só com
  // a posição.
  narrow: boolean
  menu: StudyMenu | null
  onMenuChange: (menu: StudyMenu | null) => void
  // Frase anterior (-1) ou seguinte (1), e repetir: passam pelo leitor, que
  // também volta a acompanhar o vídeo.
  onStepSentence: (direction: 1 | -1) => void
  onReplay: () => void
  onOpenOnYoutube: () => void
  onResetSize: () => void
  // Aviso do leitor na linha de mensagem (a pausa da tradução). O que a própria
  // faixa tem a dizer vem antes dele.
  notice: string | null
  // Hide text ligado: aparece o Reveal, que mostra a frase que toca.
  textHidden: boolean
  onReveal: () => void
  // As teclas das ferramentas de língua (T, V, L) entram na lista de atalhos.
  languageKeys: boolean
}

// Carregando por mais que isto, a faixa avisa que a conexão está lenta.
const SLOW_AFTER_MS = 1500
// Distância entre o menu e o botão que o abre, e entre o menu e a base da janela.
const MENU_GAP_PX = 6
const MENU_BOTTOM_PX = 8

const RECORDING_WARNING = "Mincer is recording system audio. The video's sound would end up in the recording."

interface Shortcut {
  keys: ReactNode[]
  label: string
}

const SHORTCUTS: Shortcut[] = [
  { keys: ['Space'], label: 'Play or pause' },
  {
    keys: [
      <ArrowLeft key="left" size={11} aria-label="Left arrow" />,
      <ArrowRight key="right" size={11} aria-label="Right arrow" />,
    ],
    label: 'Previous or next sentence',
  },
  { keys: ['R'], label: 'Replay this sentence' },
  { keys: ['Shift', 'R'], label: 'Loop this sentence' },
  { keys: ['P'], label: 'Pause at the end of each sentence' },
  { keys: ['F'], label: 'Follow the video again' },
  { keys: ['<', '>'], label: 'Slower or faster' },
  { keys: ['S'], label: 'Reveal the sentence that is playing (with Hide text)' },
  { keys: ['Esc'], label: 'Close the menu, or clear the selection' },
]

// As das ferramentas de língua, antes do Esc. T e L sem seleção agem na frase que toca.
const LANGUAGE_SHORTCUTS: Shortcut[] = [
  { keys: ['T'], label: 'Translate the selection, or the sentence that is playing' },
  { keys: ['V'], label: 'Add the selection to vocabulary' },
  { keys: ['L'], label: 'Listen to the selection, or replay the sentence once' },
]

function shortcutList(languageKeys: boolean): Shortcut[] {
  if (!languageKeys) return SHORTCUTS
  return [...SHORTCUTS.slice(0, -1), ...LANGUAGE_SHORTCUTS, ...SHORTCUTS.slice(-1)]
}

function rateLabel(rate: number): string {
  return `${rate}×`
}

function fetchedLabel(fetchedAt: number): string | null {
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null
  return new Date(fetchedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

interface StudyClockProps {
  playback: VideoPlayback
  durationSec: number
  narrow: boolean
}

// "00:47 / 02:42". Atualiza-se sozinho: o leitor não é re-renderizado a cada
// tique.
function StudyClock({ playback, durationSec, narrow }: StudyClockProps) {
  const seconds = usePlaybackSeconds(playback)
  return (
    <span className={styles.stripClock} data-video-clock>
      <b>{formatClock(seconds)}</b>
      {!narrow && ` / ${formatClock(durationSec)}`}
    </span>
  )
}

interface MenuYoutubeItemProps {
  playback: VideoPlayback
  onClick: () => void
}

// "Open on YouTube at 01:23": o tempo acompanha o vídeo com o menu aberto.
function MenuYoutubeItem({ playback, onClick }: MenuYoutubeItemProps) {
  const seconds = usePlaybackSeconds(playback)
  return (
    <button type="button" role="menuitem" className={styles.stripMenuItem} onClick={onClick} data-video-menu-item="youtube">
      Open on YouTube at {formatClock(seconds)}
    </button>
  )
}

// Faixa de controles do vídeo, fora da área do player: nada do app fica sobre
// ele. Os menus abrem para baixo, sobre a transcrição. Embaixo dos controles, a
// linha de mensagem.
export function StudyStrip({
  playback,
  durationSec,
  file,
  narrow,
  menu,
  onMenuChange,
  onStepSentence,
  onReplay,
  onOpenOnYoutube,
  onResetSize,
  notice,
  textHidden,
  onReveal,
  languageKeys,
}: StudyStripProps) {
  const { status, ad, recording } = playback
  const [slow, setSlow] = useState(false)
  const [menuMaxHeight, setMenuMaxHeight] = useState<number | undefined>(undefined)
  const speedRef = useRef<HTMLSpanElement>(null)
  const moreRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (status !== 'buffering') return
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [status])

  // O menu nunca passa da base da janela: com pouca altura, rola por dentro.
  const menuAnchor = menu === 'speed' ? speedRef : menu === null ? null : moreRef
  useLayoutEffect(() => {
    const anchor = menuAnchor?.current
    if (!anchor) return
    setMenuMaxHeight(
      Math.max(0, window.innerHeight - anchor.getBoundingClientRect().bottom - MENU_GAP_PX - MENU_BOTTOM_PX),
    )
  }, [menuAnchor])

  // Clique fora fecha o menu; um clique no player também (ele tira o foco da
  // janela, sem evento de mouse aqui). O Esc é do leitor.
  const menuOpen = menu !== null
  useEffect(() => {
    if (!menuOpen) return
    const close = () => onMenuChange(null)
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (speedRef.current?.contains(target) || moreRef.current?.contains(target)) return
      close()
    }
    document.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('blur', close)
    }
  }, [menuOpen, onMenuChange])

  const loading = status === 'loading'
  // No silêncio do Loop o vídeo volta sozinho: para quem olha, está tocando.
  const playing = status === 'playing' || status === 'buffering' || playback.gap
  // Num anúncio a transcrição espera: só tocar e pausar continuam valendo.
  const studyOff = loading || ad

  let message: { kind: string; text: string } | null = null
  if (loading) message = { kind: 'loading', text: 'Loading video…' }
  else if (recording === 'ask') message = { kind: 'recording-ask', text: RECORDING_WARNING }
  else if (ad) message = { kind: 'ad', text: 'Ad playing. The transcript waits for the video.' }
  else if (slow) {
    message = { kind: 'slow', text: 'Waiting for the video… The connection is slow; the transcript waits with it.' }
  } else if (recording === 'playing') message = { kind: 'recording', text: RECORDING_WARNING }
  else if (notice) message = { kind: 'notice', text: notice }
  const warns = message?.kind === 'recording-ask' || message?.kind === 'recording'

  const fetched = file ? fetchedLabel(file.source.fetchedAt) : null
  const menuStyle = { maxHeight: menuMaxHeight }

  function runAndClose(action: () => void) {
    onMenuChange(null)
    action()
  }

  return (
    <div className={styles.strip} data-video-strip>
      <div className={styles.stripRow}>
        <button
          type="button"
          className={styles.stripButton}
          onClick={() => onStepSentence(-1)}
          disabled={studyOff}
          title="Previous sentence (←)"
          aria-label="Previous sentence"
          data-video-prev
        >
          <SkipBack size={15} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.stripButton}
          onClick={onReplay}
          disabled={studyOff || playback.current < 0}
          title="Replay this sentence (R)"
          aria-label="Replay this sentence"
          data-video-replay
        >
          <ArrowCounterClockwise size={15} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.stripPlay}
          onClick={playback.toggle}
          disabled={loading}
          title="Play or pause (Space)"
          aria-label={playing ? 'Pause' : 'Play'}
          data-video-play
        >
          {playing ? <Pause size={16} weight="fill" aria-hidden /> : <Play size={16} weight="fill" aria-hidden />}
        </button>
        <button
          type="button"
          className={styles.stripButton}
          onClick={() => onStepSentence(1)}
          disabled={studyOff}
          title="Next sentence (→)"
          aria-label="Next sentence"
          data-video-next
        >
          <SkipForward size={15} aria-hidden />
        </button>
        <StudyClock playback={playback} durationSec={durationSec} narrow={narrow} />
        <span className={styles.stripSpacer} />
        {textHidden && (
          <button
            type="button"
            className={`${styles.stripToggle} ${narrow ? styles.stripToggleNarrow : ''}`}
            onClick={onReveal}
            disabled={studyOff || playback.current < 0}
            title="Show the sentence that is playing (S)"
            aria-label="Reveal"
            data-video-reveal
          >
            <Eye size={14} aria-hidden />
            {!narrow && 'Reveal'}
          </button>
        )}
        <button
          type="button"
          className={`${styles.stripToggle} ${narrow ? styles.stripToggleNarrow : ''}`}
          onClick={playback.togglePauseAtEnd}
          disabled={studyOff}
          aria-pressed={playback.pauseAtEnd}
          title="Pause at the end of each sentence (P)"
          aria-label="Pause at end"
          data-video-pause-at-end
        >
          <PauseCircle size={14} aria-hidden />
          {!narrow && 'Pause at end'}
        </button>
        <button
          type="button"
          className={`${styles.stripToggle} ${narrow ? styles.stripToggleNarrow : ''}`}
          onClick={playback.toggleLoop}
          disabled={studyOff}
          aria-pressed={playback.loop}
          title="Repeat this sentence until you turn it off (Shift+R)"
          aria-label="Loop"
          data-video-loop
        >
          <Repeat size={14} aria-hidden />
          {!narrow && 'Loop'}
        </button>
        <span className={styles.stripMenuAnchor} ref={speedRef}>
          <button
            type="button"
            className={styles.stripSpeed}
            onClick={() => onMenuChange(menu === 'speed' ? null : 'speed')}
            disabled={studyOff}
            title="Playback speed"
            aria-haspopup="menu"
            aria-expanded={menu === 'speed'}
            data-video-speed
            data-rate={playback.rate}
          >
            {rateLabel(playback.rate)}
          </button>
          {menu === 'speed' && (
            <div className={styles.stripMenu} style={menuStyle} role="menu" aria-label="Playback speed" data-video-menu="speed">
              {RATES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  role="menuitemradio"
                  aria-checked={rate === playback.rate}
                  className={styles.stripMenuItem}
                  onClick={() => runAndClose(() => playback.setRate(rate))}
                  data-video-rate={rate}
                >
                  {rateLabel(rate)}
                  {rate === playback.rate && <Check size={12} className={styles.stripMenuCheck} aria-hidden />}
                </button>
              ))}
              <p className={styles.stripMenuInfo}>YouTube offers 0.25× to 2× in steps of 0.25.</p>
            </div>
          )}
        </span>
        <span className={styles.stripMenuAnchor} ref={moreRef}>
          <button
            type="button"
            className={styles.stripButton}
            onClick={() => onMenuChange(menu === 'more' || menu === 'keys' ? null : 'more')}
            title="Transcript and video options"
            aria-label="Transcript and video options"
            aria-haspopup="menu"
            aria-expanded={menu === 'more' || menu === 'keys'}
            data-video-more
          >
            <DotsThree size={16} weight="bold" aria-hidden />
          </button>
          {menu === 'more' && (
            <div
              className={styles.stripMenu}
              style={menuStyle}
              role="menu"
              aria-label="Transcript and video options"
              data-video-menu="more"
            >
              {file && (
                <p className={styles.stripMenuInfo} data-video-menu-source>
                  {sourceLine(file.source)}
                  {fetched && ` Fetched ${fetched}.`}
                </p>
              )}
              <p className={styles.stripMenuInfo}>Watching here sends basic data to YouTube.</p>
              <MenuYoutubeItem playback={playback} onClick={() => runAndClose(onOpenOnYoutube)} />
              <button
                type="button"
                role="menuitem"
                className={styles.stripMenuItem}
                onClick={() => runAndClose(onResetSize)}
                data-video-menu-item="reset"
              >
                Reset video size
              </button>
              <hr className={styles.stripMenuRule} />
              <button
                type="button"
                role="menuitem"
                className={styles.stripMenuItem}
                onClick={() => onMenuChange('keys')}
                data-video-menu-item="keys"
              >
                Keyboard shortcuts
              </button>
            </div>
          )}
          {menu === 'keys' && (
            <div
              className={styles.stripMenu}
              style={menuStyle}
              role="menu"
              aria-label="Keyboard shortcuts"
              data-video-menu="keys"
            >
              <button
                type="button"
                role="menuitem"
                className={styles.stripMenuItem}
                onClick={() => onMenuChange('more')}
                data-video-menu-item="back"
              >
                <ArrowLeft size={13} aria-hidden />
                Back to options
              </button>
              <hr className={styles.stripMenuRule} />
              <dl className={styles.shortcutList}>
                {shortcutList(languageKeys).map((shortcut) => (
                  <div key={shortcut.label} className={styles.shortcutItem}>
                    <dt className={styles.shortcutKeys}>
                      {shortcut.keys.map((key, i) => (
                        <kbd key={i} className={styles.kbd}>
                          {key}
                        </kbd>
                      ))}
                    </dt>
                    <dd className={styles.shortcutLabel}>{shortcut.label}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </span>
      </div>
      {message && (
        <div
          className={`${styles.stripMessage} ${warns ? styles.stripMessageWarn : ''}`}
          role="status"
          data-video-message
          data-kind={message.kind}
        >
          {loading && <CircleNotch size={13} className={styles.spin} aria-hidden />}
          {warns && <span className={styles.recDot} aria-hidden />}
          <span className={styles.stripMessageText}>{message.text}</span>
          {message.kind === 'recording-ask' && (
            <>
              <button
                type="button"
                className={styles.stripMessageButton}
                onClick={playback.playAnyway}
                data-video-play-anyway
              >
                Play anyway
              </button>
              <button
                type="button"
                className={styles.stripMessageButton}
                onClick={playback.cancelPlay}
                data-video-cancel-play
              >
                Cancel
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
