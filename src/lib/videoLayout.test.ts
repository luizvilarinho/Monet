import { describe, expect, it } from 'vitest'
import { DEFAULT_RATIO, MIN_VIDEO_PX, fitColumns, videoPaneHeight } from './videoLayout'

// As medidas do relatório de UX: a coluna do meio tem 711 px de altura na janela
// de 1280×800 e 511 px na mínima (960×600).
describe('videoPaneHeight', () => {
  it('proporção padrão: 299 px na janela de 1280×800 e 215 px na mínima', () => {
    expect(videoPaneHeight({ columnHeight: 711, columnWidth: 640, ratio: DEFAULT_RATIO })).toBe(299)
    expect(videoPaneHeight({ columnHeight: 511, columnWidth: 572, ratio: DEFAULT_RATIO })).toBe(215)
  })

  it('arrastando ao máximo: para na largura da coluna (346) ou no mínimo da transcrição (283)', () => {
    expect(videoPaneHeight({ columnHeight: 711, columnWidth: 640, ratio: 0.95 })).toBe(346)
    expect(videoPaneHeight({ columnHeight: 511, columnWidth: 572, ratio: 0.95 })).toBe(283)
  })

  it('nunca abaixo do mínimo do YouTube', () => {
    expect(videoPaneHeight({ columnHeight: 711, columnWidth: 640, ratio: 0.05 })).toBe(MIN_VIDEO_PX)
    expect(videoPaneHeight({ columnHeight: 440, columnWidth: 900, ratio: DEFAULT_RATIO })).toBe(MIN_VIDEO_PX)
  })

  it('coluna em que nem o mínimo cabe: vale o mínimo do player', () => {
    // Estreita demais para 200 px em 16:9, e baixa demais para sobrar transcrição.
    expect(videoPaneHeight({ columnHeight: 711, columnWidth: 320, ratio: DEFAULT_RATIO })).toBe(MIN_VIDEO_PX)
    expect(videoPaneHeight({ columnHeight: 300, columnWidth: 900, ratio: DEFAULT_RATIO })).toBe(MIN_VIDEO_PX)
    expect(videoPaneHeight({ columnHeight: 0, columnWidth: 0, ratio: DEFAULT_RATIO })).toBe(MIN_VIDEO_PX)
  })

  it('coluna larga e alta: a proporção pedida', () => {
    expect(videoPaneHeight({ columnHeight: 1000, columnWidth: 1400, ratio: 0.5 })).toBe(500)
  })
})

// A coluna da esquerda tem 300 px aberta e 48 recolhida; o Chat e as Notes, 340
// por padrão. O meio não fica abaixo de 400.
describe('fitColumns', () => {
  const both = { leftOpen: true, rightOpen: true, rightWidth: 340 }

  it('janela mínima (960) com as duas abertas: o meio teria 320, e a aberta por último fica', () => {
    expect(fitColumns({ width: 960, ...both, lastOpened: 'right' })).toBe('left')
    expect(fitColumns({ width: 960, ...both, lastOpened: 'left' })).toBe('right')
  })

  it('janela de 1280 com as duas abertas: o meio tem 640, nada fecha', () => {
    expect(fitColumns({ width: 1280, ...both, lastOpened: 'right' })).toBeNull()
    expect(fitColumns({ width: 1280, ...both, lastOpened: 'left' })).toBeNull()
  })

  it('o limite é 400 px no meio', () => {
    expect(fitColumns({ width: 1040, ...both, lastOpened: 'right' })).toBeNull()
    expect(fitColumns({ width: 1039, ...both, lastOpened: 'right' })).toBe('left')
  })

  it('a largura da coluna da direita entra na conta', () => {
    expect(fitColumns({ width: 1280, ...both, rightWidth: 560, lastOpened: 'right' })).toBeNull()
    expect(fitColumns({ width: 1280, ...both, rightWidth: 600, lastOpened: 'right' })).toBe('left')
  })

  it('uma coluna aberta sozinha nunca é fechada', () => {
    expect(fitColumns({ width: 960, leftOpen: false, rightOpen: true, rightWidth: 560, lastOpened: 'right' })).toBeNull()
    expect(fitColumns({ width: 600, leftOpen: true, rightOpen: false, rightWidth: 0, lastOpened: 'left' })).toBeNull()
    expect(fitColumns({ width: 300, leftOpen: false, rightOpen: false, rightWidth: 0, lastOpened: 'left' })).toBeNull()
  })

  it('sem medida ainda, nada fecha', () => {
    expect(fitColumns({ width: 0, ...both, lastOpened: 'right' })).toBeNull()
  })
})
