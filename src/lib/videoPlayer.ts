// Interface do player de vídeo. O leitor só fala com ela: a implementação por
// mensagens fica em `youtubeFramePlayer.ts`, e trocar para o script oficial do
// YouTube é escrever outra fábrica com a mesma interface.

export type VideoPlayerStatus = 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'unavailable'

export interface VideoPlayerSnapshot {
  status: VideoPlayerStatus
  time: number // segundos, a última posição que o player informou
  receivedAt: number // performance.now() dessa posição
  rate: number
  duration: number // segundos que o player informa; 0 = ainda não informou
  errorCode: number | null // código do player em 'unavailable'; null no tempo limite
}

export interface VideoPlayer {
  mount(container: HTMLElement): void // cria o quadro dentro do container
  destroy(): void
  play(): void
  pause(): void
  seek(seconds: number): void
  setRate(rate: number): void
  blur(): void // tira o foco do quadro
  snapshot(): VideoPlayerSnapshot
  subscribe(listener: (snapshot: VideoPlayerSnapshot) => void): () => void
}

export interface VideoPlayerOptions {
  videoId: string
  startSec: number
}

// Posição agora: o player informa a posição algumas vezes por segundo, e entre
// uma e outra o relógio local a leva adiante enquanto o vídeo toca.
export function positionNow(snapshot: VideoPlayerSnapshot, now: number): number {
  if (snapshot.status !== 'playing') return snapshot.time
  return snapshot.time + ((now - snapshot.receivedAt) / 1000) * snapshot.rate
}

// Anúncio (hipótese a provar no app): enquanto ele toca, a duração que o player
// informa é a do anúncio, diferente da do vídeo.
export function isAdDuration(knownSec: number, reportedSec: number): boolean {
  return knownSec > 0 && reportedSec > 0 && Math.abs(reportedSec - knownSec) > Math.max(3, knownSec * 0.1)
}
