import { describe, expect, it } from 'vitest'
import type { VideoPlayerSnapshot } from './videoPlayer'
import { RATES, followScroll, msUntil, sentenceIndexAt, stepRate } from './videoSync'

describe('sentenceIndexAt', () => {
  // Três frases: 4 s, 5,2 s e 60 s (um silêncio longo antes da última).
  const starts = [4, 5.2, 60]

  it('antes da primeira frase não há frase', () => {
    expect(sentenceIndexAt(starts, 0, -1)).toBe(-1)
    expect(sentenceIndexAt(starts, 3.99, -1)).toBe(-1)
    expect(sentenceIndexAt(starts, 1, 2)).toBe(-1)
  })

  it('no meio: a frase que começou por último', () => {
    expect(sentenceIndexAt(starts, 4, -1)).toBe(0)
    expect(sentenceIndexAt(starts, 5.19, 0)).toBe(0)
    expect(sentenceIndexAt(starts, 5.2, 0)).toBe(1)
    expect(sentenceIndexAt(starts, 6, 1)).toBe(1)
  })

  it('num silêncio entre frases fica a anterior', () => {
    expect(sentenceIndexAt(starts, 30, 1)).toBe(1)
    expect(sentenceIndexAt(starts, 59.99, 1)).toBe(1)
  })

  it('depois da última frase fica a última', () => {
    expect(sentenceIndexAt(starts, 60, 1)).toBe(2)
    expect(sentenceIndexAt(starts, 9999, 2)).toBe(2)
  })

  it('a dica errada não muda a resposta (salto para trás, para a frente, dica fora da lista)', () => {
    const many = Array.from({ length: 200 }, (_, i) => i * 3)
    for (const hint of [-1, 0, 57, 199, 500, -7]) {
      expect(sentenceIndexAt(many, 301, hint)).toBe(100)
      expect(sentenceIndexAt(many, 0, hint)).toBe(0)
      expect(sentenceIndexAt(many, 598, hint)).toBe(199)
      expect(sentenceIndexAt(many, -1, hint)).toBe(-1)
    }
  })

  it('frases com o mesmo início: vale a de maior índice', () => {
    expect(sentenceIndexAt([4, 4, 9], 4, -1)).toBe(1)
    expect(sentenceIndexAt([4, 4, 9], 4, 0)).toBe(1)
  })

  it('transcrição vazia', () => {
    expect(sentenceIndexAt([], 10, -1)).toBe(-1)
    expect(sentenceIndexAt([], 10, 3)).toBe(-1)
  })
})

describe('followScroll', () => {
  const areaHeight = 300

  it('dentro da faixa (12% a 70% da altura) a rolagem não anda', () => {
    expect(followScroll({ areaHeight, sentenceTop: 90, sentenceBottom: 116 })).toBeNull()
    expect(followScroll({ areaHeight, sentenceTop: 36, sentenceBottom: 62 })).toBeNull()
    expect(followScroll({ areaHeight, sentenceTop: 184, sentenceBottom: 210 })).toBeNull()
  })

  it('abaixo da faixa: desce o que falta para a frase ficar a 30% do topo', () => {
    expect(followScroll({ areaHeight, sentenceTop: 190, sentenceBottom: 216 })).toBe(100)
    expect(followScroll({ areaHeight, sentenceTop: 900, sentenceBottom: 926 })).toBe(810)
  })

  it('acima da faixa: sobe até a frase ficar a 30% do topo', () => {
    expect(followScroll({ areaHeight, sentenceTop: 30, sentenceBottom: 56 })).toBe(-60)
    expect(followScroll({ areaHeight, sentenceTop: -400, sentenceBottom: -374 })).toBe(-490)
  })
})

describe('msUntil', () => {
  // O player informou 47 s quando o relógio local marcava 5000 ms.
  function snapshot(patch: Partial<VideoPlayerSnapshot> = {}): VideoPlayerSnapshot {
    return { status: 'playing', time: 47, receivedAt: 5000, rate: 1, duration: 162, errorCode: null, ...patch }
  }

  it('tocando: o que falta até o fim, descontado o tempo desde a última posição', () => {
    expect(msUntil(50, snapshot(), 5000)).toBeCloseTo(3000, 6)
    expect(msUntil(50, snapshot(), 5200)).toBeCloseTo(2800, 6)
  })

  it('a velocidade entra duas vezes: a posição anda nela, e o que falta dura mais ou menos', () => {
    // A 0,75×, 200 ms de relógio são 0,15 s de vídeo: faltam 2,85 s de vídeo, 3,8 s de relógio.
    expect(msUntil(50, snapshot({ rate: 0.75 }), 5200)).toBeCloseTo(3800, 6)
    // A 1,25×: faltam 2,75 s de vídeo, 2,2 s de relógio.
    expect(msUntil(50, snapshot({ rate: 1.25 }), 5200)).toBeCloseTo(2200, 6)
  })

  it('depois do fim, o valor é negativo', () => {
    expect(msUntil(46.5, snapshot(), 5000)).toBeCloseTo(-500, 6)
  })

  it('parado, a posição não anda com o relógio', () => {
    expect(msUntil(50, snapshot({ status: 'paused' }), 9000)).toBeCloseTo(3000, 6)
  })

  it('uma velocidade que não serve vale 1', () => {
    expect(msUntil(50, snapshot({ status: 'paused', rate: 0 }), 5000)).toBeCloseTo(3000, 6)
  })
})

describe('stepRate', () => {
  it('as velocidades da faixa, em ordem', () => {
    expect(RATES).toEqual([0.5, 0.75, 1, 1.25])
  })

  it('um degrau acima ou abaixo', () => {
    expect(stepRate(1, 1)).toBe(1.25)
    expect(stepRate(1, -1)).toBe(0.75)
    expect(stepRate(0.75, -1)).toBe(0.5)
  })

  it('na ponta, fica onde está', () => {
    expect(stepRate(1.25, 1)).toBe(1.25)
    expect(stepRate(0.5, -1)).toBe(0.5)
  })

  it('de uma velocidade escolhida no player, vai ao degrau vizinho da faixa', () => {
    expect(stepRate(2, -1)).toBe(1.25)
    expect(stepRate(2, 1)).toBe(2)
    expect(stepRate(0.25, 1)).toBe(0.5)
    expect(stepRate(0.25, -1)).toBe(0.25)
    expect(stepRate(0.9, 1)).toBe(1)
    expect(stepRate(0.9, -1)).toBe(0.75)
  })
})
