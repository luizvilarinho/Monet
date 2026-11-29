import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoTranscript } from '../../lib/videoTranscript'
import { TranscriptSheet } from './TranscriptSheet'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// A seleção e as marcas das palavras guardadas leem este DOM: o teste fixa o
// formato dele. Texto inventado.
const TRANSCRIPT: VideoTranscript = {
  sentences: [
    { index: 0, text: 'Bonjour à tous.', start: 4, end: 5.16, from: 0, to: 3, paragraph: 0 },
    { index: 1, text: 'On commence tôt.', start: 5.2, end: 6.36, from: 3, to: 6, paragraph: 0 },
    { index: 2, text: 'Voici le levain.', start: 60, end: 61.16, from: 6, to: 9, paragraph: 1 },
  ],
  paragraphs: [
    { index: 0, start: 4, first: 0, last: 2, chapterTitle: null },
    { index: 1, start: 60, first: 2, last: 3, chapterTitle: 'Le levain' },
  ],
  starts: [4, 5.2, 60],
}

const TEXT_NODE = 3

let host: HTMLDivElement
let root: Root
const onParagraphTime = vi.fn()
const onSentenceClick = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  onParagraphTime.mockClear()
  onSentenceClick.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root.render(
      <TranscriptSheet
        transcript={TRANSCRIPT}
        fontScale={1.5}
        onParagraphTime={onParagraphTime}
        onSentenceClick={onSentenceClick}
      />,
    )
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.getSelection()?.removeAllRanges()
  vi.useRealTimers()
})

// Um clique de verdade leva a contagem em `detail`: 1 no simples, 2 no segundo
// de um duplo clique.
function click(target: Element, detail = 1) {
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
  })
}

function selectContents(node: Node) {
  const range = document.createRange()
  range.selectNodeContents(node)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

describe('TranscriptSheet', () => {
  it('um <p data-p> por parágrafo e um <span data-s> por frase', () => {
    const paragraphs = Array.from(host.querySelectorAll('p'))
    expect(paragraphs.map((p) => p.getAttribute('data-p'))).toEqual(['0', '1'])
    expect(paragraphs.map((p) => Array.from(p.querySelectorAll('span')).map((s) => s.getAttribute('data-s')))).toEqual([
      ['0', '1'],
      ['2'],
    ])
  })

  it('cada frase é um único nó de texto, com um espaço entre as frases, fora dos spans', () => {
    for (const sentence of TRANSCRIPT.sentences) {
      const span = host.querySelector(`[data-s="${sentence.index}"]`)!
      expect(span.childNodes).toHaveLength(1)
      expect(span.firstChild!.nodeType).toBe(TEXT_NODE)
      expect(span.firstChild!.textContent).toBe(sentence.text)
    }
    const first = host.querySelector('[data-p="0"]')!
    expect(Array.from(first.childNodes).map((node) => (node.nodeType === TEXT_NODE ? node.textContent : 'span'))).toEqual([
      'span',
      ' ',
      'span',
    ])
    expect(first.textContent).toBe('Bonjour à tous. On commence tôt.')
    // Parágrafo de uma frase só: nenhum espaço sobrando.
    expect(host.querySelector('[data-p="1"]')!.childNodes).toHaveLength(1)
  })

  it('o tempo do parágrafo fica fora do <p> e não tem nó de texto', () => {
    const times = Array.from(host.querySelectorAll('button'))
    expect(times.map((b) => b.getAttribute('data-time'))).toEqual(['00:04', '01:00'])
    for (const time of times) {
      expect(time.childNodes).toHaveLength(0)
      expect(time.closest('p')).toBeNull()
    }
    expect(host.textContent).toBe('Bonjour à tous. On commence tôt.Le levainVoici le levain.')
  })

  it('o título do capítulo é um <h3> antes do parágrafo', () => {
    const sheet = host.firstElementChild!
    expect(Array.from(sheet.children).map((el) => el.tagName)).toEqual(['BUTTON', 'P', 'H3', 'BUTTON', 'P'])
    expect(sheet.querySelector('h3')!.textContent).toBe('Le levain')
  })

  it('o tamanho do texto acompanha a escala', () => {
    expect((host.firstElementChild as HTMLElement).style.fontSize).toBe('24px')
  })

  it('o clique no tempo avisa qual é o parágrafo', () => {
    const second = host.querySelectorAll('button')[1]
    act(() => second.click())
    expect(onParagraphTime).toHaveBeenCalledTimes(1)
    expect(onParagraphTime).toHaveBeenCalledWith(1)
    // O tempo não é uma frase.
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })

  it('o tempo do parágrafo diz o que o clique faz', () => {
    const times = Array.from(host.querySelectorAll('button'))
    expect(times.map((b) => b.getAttribute('title'))).toEqual(['Play from 00:04', 'Play from 01:00'])
    expect(times.map((b) => b.getAttribute('aria-label'))).toEqual(['Play from 00:04', 'Play from 01:00'])
  })

  it('clique simples numa frase: avisa qual é, depois da espera do duplo clique', () => {
    click(host.querySelector('[data-s="1"]')!)
    vi.advanceTimersByTime(249)
    expect(onSentenceClick).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onSentenceClick).toHaveBeenCalledTimes(1)
    expect(onSentenceClick).toHaveBeenCalledWith(1)
  })

  it('duplo clique numa frase não avisa: só seleciona a palavra', () => {
    const sentence = host.querySelector('[data-s="2"]')!
    click(sentence, 1)
    vi.advanceTimersByTime(120)
    click(sentence, 2)
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })

  it('o clique que termina uma seleção não avisa', () => {
    const sentence = host.querySelector('[data-s="0"]')!
    selectContents(sentence)
    click(sentence)
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })

  it('uma seleção feita durante a espera cancela o aviso', () => {
    const sentence = host.querySelector('[data-s="0"]')!
    click(sentence)
    vi.advanceTimersByTime(100)
    selectContents(sentence)
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })

  it('clique fora das frases (entre parágrafos, no título do capítulo) não avisa', () => {
    click(host.firstElementChild!)
    click(host.querySelector('h3')!)
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })

  it('desmontar durante a espera cancela o aviso', () => {
    click(host.querySelector('[data-s="1"]')!)
    act(() => root.render(null))
    vi.advanceTimersByTime(1000)
    expect(onSentenceClick).not.toHaveBeenCalled()
  })
})
