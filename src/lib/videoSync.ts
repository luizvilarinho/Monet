// Sincronização do vídeo com a transcrição: qual frase toca num instante,
// quando a rolagem tem de andar para a frase continuar à vista, e quanto falta
// para o fim de uma frase. Funções puras.
import { positionNow, type VideoPlayerSnapshot } from './videoPlayer'

// Velocidades da faixa de controles. São degraus do próprio YouTube, que vai de
// 0,25× a 2×.
export const RATES = [0.5, 0.75, 1, 1.25]

// A frase só é levada de volta quando sai desta faixa da altura da área, e então
// vai para esta altura: lendo no ritmo do vídeo, a página não fica pulando.
const FOLLOW_BAND_TOP = 0.12
const FOLLOW_BAND_BOTTOM = 0.7
const FOLLOW_ANCHOR = 0.3

// A frase do instante `t`: o maior índice com `starts[i] <= t`; -1 antes da
// primeira. Num silêncio entre frases fica a anterior. `hint` é a frase atual:
// quase sempre a resposta é ela ou a seguinte, e só um salto pede a busca.
export function sentenceIndexAt(starts: number[], t: number, hint: number): number {
  const holds = (i: number) =>
    i >= -1 && i < starts.length && (i < 0 || starts[i] <= t) && (i + 1 >= starts.length || starts[i + 1] > t)
  if (holds(hint)) return hint
  if (holds(hint + 1)) return hint + 1

  let low = 0
  let high = starts.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (starts[mid] <= t) low = mid + 1
    else high = mid
  }
  return low - 1
}

// Quanto rolar para a frase voltar à vista: `null` enquanto ela está dentro da
// faixa; fora dela, o deslocamento que põe o topo da frase na altura de
// FOLLOW_ANCHOR. `sentenceTop` e `sentenceBottom` são medidos a partir do topo
// da área.
export function followScroll(input: {
  areaHeight: number
  sentenceTop: number
  sentenceBottom: number
}): number | null {
  const { areaHeight, sentenceTop, sentenceBottom } = input
  if (sentenceTop >= areaHeight * FOLLOW_BAND_TOP && sentenceBottom <= areaHeight * FOLLOW_BAND_BOTTOM) return null
  return sentenceTop - areaHeight * FOLLOW_ANCHOR
}

// Quanto falta, em milissegundos de relógio, para o vídeo chegar a `endSec` na
// velocidade em que toca. Negativo quando já passou. Serve para agendar a pausa
// no fim de uma frase: reagir à posição que o player informa chegaria atrasado.
export function msUntil(endSec: number, snapshot: VideoPlayerSnapshot, now: number): number {
  const rate = snapshot.rate > 0 ? snapshot.rate : 1
  return ((endSec - positionNow(snapshot, now)) / rate) * 1000
}

// A velocidade um degrau acima (1) ou abaixo (-1) da atual; a mesma quando não
// há degrau desse lado. A atual pode não ser um degrau da faixa: o menu do
// próprio player oferece outras.
export function stepRate(current: number, direction: 1 | -1): number {
  const candidates = RATES.filter((rate) => (direction > 0 ? rate > current : rate < current))
  if (candidates.length === 0) return current
  return direction > 0 ? candidates[0] : candidates[candidates.length - 1]
}
