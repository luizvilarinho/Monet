// Medidas da coluna do vídeo: quanto da altura fica com o player, e qual coluna
// do lado cede quando o meio aperta. Funções puras.

// Proporção do player na altura da coluna quando o usuário não mexeu na divisória.
export const DEFAULT_RATIO = 0.42
// Mínimo do YouTube para o player embutido.
export const MIN_VIDEO_PX = 200
const MIN_TRANSCRIPT_PX = 160
// O que a coluna tem de altura fixa além do player e da transcrição: 16 de
// respiro do vídeo, 44 da faixa de controles e 8 da divisória.
const FIXED_PX = 68
// Respiro dos lados do player dentro da coluna.
const SIDE_PX = 24

// Altura do player (16:9) numa coluna: a proporção pedida, nunca abaixo do
// mínimo do YouTube, nunca mais largo que a coluna e sem deixar a transcrição
// com menos que o mínimo dela. Numa coluna em que nem o mínimo cabe, vale o
// mínimo do player.
export function videoPaneHeight(input: { columnHeight: number; columnWidth: number; ratio: number }): number {
  const { columnHeight, columnWidth, ratio } = input
  const max = Math.min(
    Math.floor(((columnWidth - SIDE_PX) * 9) / 16),
    columnHeight - FIXED_PX - MIN_TRANSCRIPT_PX,
  )
  if (max < MIN_VIDEO_PX) return MIN_VIDEO_PX
  return Math.min(Math.max(Math.round(ratio * columnHeight), MIN_VIDEO_PX), max)
}

// A coluna do meio (vídeo e transcrição) nunca fica com menos que isto.
export const MIN_MIDDLE_PX = 400
// Coluna da esquerda (Contents): aberta e recolhida.
export const LEFT_OPEN_PX = 300
export const LEFT_COLLAPSED_PX = 48

// Com as duas colunas do lado abertas e o meio abaixo do mínimo, a que foi
// aberta por último fica e a outra cede: devolve qual fecha ('left' recolhe ao
// trilho, 'right' fecha o Chat ou as Notes), ou `null` quando nada precisa
// fechar. Uma coluna aberta sozinha nunca é fechada. `width` é a largura das
// três colunas juntas; 0 = ainda sem medida.
export function fitColumns(input: {
  width: number
  leftOpen: boolean
  rightOpen: boolean
  rightWidth: number
  lastOpened: 'left' | 'right'
}): 'left' | 'right' | null {
  const { width, leftOpen, rightOpen, rightWidth, lastOpened } = input
  if (width <= 0 || !leftOpen || !rightOpen) return null
  if (width - LEFT_OPEN_PX - rightWidth >= MIN_MIDDLE_PX) return null
  return lastOpened === 'left' ? 'right' : 'left'
}
