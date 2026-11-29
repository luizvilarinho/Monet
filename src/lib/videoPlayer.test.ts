import { describe, expect, it } from 'vitest'
import { isAdDuration, positionNow, type VideoPlayerSnapshot } from './videoPlayer'

function snapshot(patch: Partial<VideoPlayerSnapshot> = {}): VideoPlayerSnapshot {
  return { status: 'playing', time: 47, receivedAt: 1000, rate: 1, duration: 162, errorCode: null, ...patch }
}

describe('positionNow', () => {
  it('tocando: a última posição mais o tempo de relógio que passou, na velocidade do vídeo', () => {
    expect(positionNow(snapshot(), 1000)).toBe(47)
    expect(positionNow(snapshot(), 1200)).toBeCloseTo(47.2)
    expect(positionNow(snapshot({ rate: 0.5 }), 1200)).toBeCloseTo(47.1)
    expect(positionNow(snapshot({ rate: 1.25 }), 1800)).toBeCloseTo(48)
  })

  it('fora de "tocando", a posição não anda com o relógio', () => {
    for (const status of ['loading', 'ready', 'paused', 'buffering', 'ended', 'unavailable'] as const) {
      expect(positionNow(snapshot({ status }), 9000)).toBe(47)
    }
  })
})

describe('isAdDuration', () => {
  it('a duração informada igual (ou quase) à do vídeo não é anúncio', () => {
    expect(isAdDuration(162, 162)).toBe(false)
    expect(isAdDuration(162, 161.4)).toBe(false)
    // A folga é de 10% da duração, com piso de 3 s.
    expect(isAdDuration(162, 178)).toBe(false)
    expect(isAdDuration(20, 23)).toBe(false)
  })

  it('a duração informada diferente da do vídeo é anúncio', () => {
    expect(isAdDuration(162, 15)).toBe(true)
    expect(isAdDuration(162, 179)).toBe(true)
    expect(isAdDuration(20, 24)).toBe(true)
    expect(isAdDuration(5400, 30)).toBe(true)
  })

  it('sem uma das duas durações não há como dizer', () => {
    expect(isAdDuration(162, 0)).toBe(false)
    expect(isAdDuration(0, 15)).toBe(false)
  })
})
