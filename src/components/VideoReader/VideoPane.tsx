import type { RefObject } from 'react'
import { ArrowSquareOut, WarningCircle, WifiSlash } from '@phosphor-icons/react'
import type { VideoPlayback } from './useVideoPlayback'
import styles from './VideoReader.module.css'

interface VideoPaneProps {
  status: VideoPlayback['status']
  // Código do erro do player, num atributo da faixa (para o diagnóstico; o texto não muda).
  errorCode: number | null
  // Onde o `useVideoPlayback` monta o quadro do player.
  frameRef: RefObject<HTMLDivElement | null>
  // Altura do player, em px (16:9).
  frameHeight: number
  onRetry: () => void
  onOpenOnYoutube: () => void
}

// O lugar do vídeo. Com player, o quadro em 16:9, centralizado: nada do app é
// desenhado sobre ele. Sem player (sem internet, vídeo indisponível ou que não
// se deixa embutir), uma faixa estreita, e a transcrição fica com a altura.
export function VideoPane({ status, errorCode, frameRef, frameHeight, onRetry, onOpenOnYoutube }: VideoPaneProps) {
  if (status === 'offline') {
    return (
      <div className={styles.videoBar} role="status" data-video-pane data-player-status={status} data-video-error={status}>
        <WifiSlash size={16} aria-hidden />
        <span className={styles.videoBarText}>
          You're offline. The transcript works here; the video needs internet.
        </span>
        <button type="button" className={styles.toolbarButton} onClick={onRetry}>
          Try again
        </button>
      </div>
    )
  }

  // Os códigos de erro do player não distinguem as causas: a mensagem cobre todas.
  if (status === 'unavailable' || status === 'blocked') {
    return (
      <div
        className={`${styles.videoBar} ${styles.videoBarWarn}`}
        role="status"
        data-video-pane
        data-player-status={status}
        data-video-error={status}
        // "timeout": o player não ficou pronto a tempo (sem código).
        data-video-error-code={status === 'unavailable' ? (errorCode ?? 'timeout') : undefined}
      >
        <WarningCircle size={16} aria-hidden />
        <span className={styles.videoBarText}>
          This video can't play here. It may have been removed or made private, be age-restricted, or its owner
          doesn't allow it in other apps.
        </span>
        <button type="button" className={styles.toolbarButton} onClick={onOpenOnYoutube}>
          <ArrowSquareOut size={13} aria-hidden />
          Open on YouTube
        </button>
        <button type="button" className={styles.toolbarButton} onClick={onRetry}>
          Try again
        </button>
      </div>
    )
  }

  return (
    <div className={styles.videoPane} data-video-pane data-player-status={status}>
      <div
        ref={frameRef}
        className={styles.videoFrame}
        style={{ width: Math.round((frameHeight * 16) / 9), height: frameHeight }}
        data-video-frame
      />
    </div>
  )
}
