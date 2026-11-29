import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TranscriptSheet } from '../components/VideoReader/TranscriptSheet'
import { rangeForWords, readRange, readSelection, sentenceOfWord } from './videoSelection'
import type { VideoTranscript, VideoWordTuple } from './videoTranscript'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// A seleção é lida no DOM de verdade da transcrição (`TranscriptSheet`). Texto
// inventado. As palavras 0 e 2 têm um espaço dentro: o sinal solto fica colado.
const WORDS: VideoWordTuple[] = [
  ['« Bonjour', 4000, 4400],
  ['à', 4400, 4600],
  ['tous »,', 4600, 5000],
  ['dit-elle.', 5000, 5600],
  ['On', 6000, 6200],
  ['commence', 6200, 6800],
  ['tôt.', 6800, 7200],
  ['Voici', 60000, 60400],
  ['le', 60400, 60600],
  ['levain.', 60600, 61200],
]

// Frase 0: "« Bonjour" 0–9, "à" 10–11, "tous »," 12–19, "dit-elle." 20–29.
// Frase 1: "On" 0–2, "commence" 3–11, "tôt." 12–16.
// Frase 2 (outro parágrafo, depois de um título): "Voici" 0–5, "le" 6–8, "levain." 9–16.
const TRANSCRIPT: VideoTranscript = {
  sentences: [
    { index: 0, text: '« Bonjour à tous », dit-elle.', start: 4, end: 5.6, from: 0, to: 4, paragraph: 0 },
    { index: 1, text: 'On commence tôt.', start: 6, end: 7.2, from: 4, to: 7, paragraph: 0 },
    { index: 2, text: 'Voici le levain.', start: 60, end: 61.2, from: 7, to: 10, paragraph: 1 },
  ],
  paragraphs: [
    { index: 0, start: 4, first: 0, last: 2, chapterTitle: null },
    { index: 1, start: 60, first: 2, last: 3, chapterTitle: 'Le levain' },
  ],
  starts: [4, 6, 60],
}

let host: HTMLDivElement
let root: Root
const noop = () => {}

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root.render(
      createElement(TranscriptSheet, {
        transcript: TRANSCRIPT,
        fontScale: 1,
        onParagraphTime: noop,
        onSentenceClick: noop,
      }),
    )
  })
})

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  act(() => root.unmount())
  host.remove()
})

// O nó de texto da frase.
const textOf = (sentence: number) => host.querySelector(`[data-s="${sentence}"]`)!.firstChild!

function select(startNode: Node, startOffset: number, endNode: Node, endOffset: number) {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

// O que interessa da leitura, sem o retângulo.
function read() {
  const selection = readSelection(host, TRANSCRIPT, WORDS)
  if (!selection) return null
  const { text, first, last, from, to } = selection
  return { text, first, last, from, to }
}

describe('readSelection', () => {
  it('uma palavra: a frase e o índice dela no arquivo', () => {
    select(textOf(1), 3, textOf(1), 11)
    expect(read()).toEqual({ text: 'commence', first: 1, last: 1, from: 5, to: 6 })
    expect(readSelection(host, TRANSCRIPT, WORDS)!.rect).toBeDefined()
  })

  it('meia palavra: o texto é o selecionado, e a palavra tocada entra inteira nos índices', () => {
    select(textOf(1), 5, textOf(1), 9)
    expect(read()).toEqual({ text: 'mmen', first: 1, last: 1, from: 5, to: 6 })
  })

  it('palavra com espaço dentro (o sinal solto colado) conta como uma', () => {
    select(textOf(0), 12, textOf(0), 16)
    expect(read()).toEqual({ text: 'tous', first: 0, last: 0, from: 2, to: 3 })
    select(textOf(0), 2, textOf(0), 11)
    expect(read()).toEqual({ text: 'Bonjour à', first: 0, last: 0, from: 0, to: 2 })
    select(textOf(0), 20, textOf(0), 29)
    expect(read()).toEqual({ text: 'dit-elle.', first: 0, last: 0, from: 3, to: 4 })
  })

  it('duas frases de parágrafos diferentes: o título que fica no meio não entra no texto', () => {
    select(textOf(1), 12, textOf(2), 5)
    expect(read()).toEqual({ text: 'tôt. Voici', first: 1, last: 2, from: 6, to: 8 })
  })

  it('três frases: as do meio entram inteiras', () => {
    select(textOf(0), 20, textOf(2), 8)
    expect(read()).toEqual({
      text: 'dit-elle. On commence tôt. Voici le',
      first: 0,
      last: 2,
      from: 3,
      to: 9,
    })
  })

  it('seleção que começa num título: vai à primeira frase de dentro dela', () => {
    select(host.querySelector('h3')!.firstChild!, 3, textOf(2), 8)
    expect(read()).toEqual({ text: 'Voici le', first: 2, last: 2, from: 7, to: 9 })
  })

  it('ponta no espaço entre duas frases, ou no começo da frase seguinte: fica na frase de dentro', () => {
    const between = host.querySelector('[data-s="0"]')!.nextSibling!
    select(textOf(0), 20, between, 1)
    expect(read()).toEqual({ text: 'dit-elle.', first: 0, last: 0, from: 3, to: 4 })
    select(textOf(0), 20, textOf(1), 0)
    expect(read()).toEqual({ text: 'dit-elle.', first: 0, last: 0, from: 3, to: 4 })
    // Começando no fim de uma frase, a seleção é da seguinte.
    select(textOf(0), 29, textOf(1), 2)
    expect(read()).toEqual({ text: 'On', first: 1, last: 1, from: 4, to: 5 })
  })

  it('o espaço que o duplo clique leva junto com a palavra não entra', () => {
    select(textOf(1), 0, textOf(1), 3)
    expect(read()).toEqual({ text: 'On', first: 1, last: 1, from: 4, to: 5 })
    select(textOf(1), 2, textOf(1), 12)
    expect(read()).toEqual({ text: 'commence', first: 1, last: 1, from: 5, to: 6 })
  })

  it('o parágrafo inteiro, ou a frase inteira pelo elemento', () => {
    const paragraph = host.querySelector('[data-p="0"]')!
    select(paragraph, 0, paragraph, paragraph.childNodes.length)
    expect(read()).toEqual({
      text: '« Bonjour à tous », dit-elle. On commence tôt.',
      first: 0,
      last: 1,
      from: 0,
      to: 7,
    })
    const span = host.querySelector('[data-s="1"]')!
    select(span, 0, span, 1)
    expect(read()).toEqual({ text: 'On commence tôt.', first: 1, last: 1, from: 4, to: 7 })
  })

  it('sem seleção, com ela vazia, ou sem tocar nenhuma frase: null', () => {
    expect(read()).toBeNull()
    select(textOf(1), 3, textOf(1), 3)
    expect(read()).toBeNull()
    const title = host.querySelector('h3')!.firstChild!
    select(title, 0, title, 9)
    expect(read()).toBeNull()
    // Só o espaço entre duas frases.
    const between = host.querySelector('[data-s="0"]')!.nextSibling!
    select(between, 0, between, 1)
    expect(read()).toBeNull()
  })

  it('transcrição que não é a que está na tela: null', () => {
    select(textOf(1), 3, textOf(1), 11)
    const other = { ...TRANSCRIPT, sentences: TRANSCRIPT.sentences.slice(0, 2) }
    expect(readSelection(host, other, WORDS)).toBeNull()
  })
})

describe('rangeForWords', () => {
  it('as palavras de uma frase: do começo da primeira ao fim da última', () => {
    const range = rangeForWords(host, TRANSCRIPT, WORDS, 5, 6)!
    expect(range.startContainer).toBe(textOf(1))
    expect(range.toString()).toBe('commence')
    expect(rangeForWords(host, TRANSCRIPT, WORDS, 2, 4)!.toString()).toBe('tous », dit-elle.')
    expect(rangeForWords(host, TRANSCRIPT, WORDS, 0, 1)!.toString()).toBe('« Bonjour')
  })

  it('palavras de frases diferentes: cada ponta na sua frase', () => {
    const range = rangeForWords(host, TRANSCRIPT, WORDS, 6, 8)!
    expect(range.startContainer).toBe(textOf(1))
    expect(range.startOffset).toBe(12)
    expect(range.endContainer).toBe(textOf(2))
    expect(range.endOffset).toBe(5)
  })

  it('é o caminho inverso da leitura', () => {
    for (const [from, to] of [
      [0, 2],
      [2, 3],
      [3, 9],
      [4, 7],
      [9, 10],
    ]) {
      const range = rangeForWords(host, TRANSCRIPT, WORDS, from, to)!
      const selection = document.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      expect(read()).toMatchObject({ from, to })
    }
  })

  it('palavras que não existem: null', () => {
    expect(rangeForWords(host, TRANSCRIPT, WORDS, 3, 3)).toBeNull()
    expect(rangeForWords(host, TRANSCRIPT, WORDS, 5, 4)).toBeNull()
    expect(rangeForWords(host, TRANSCRIPT, WORDS, -1, 2)).toBeNull()
    expect(rangeForWords(host, TRANSCRIPT, WORDS, 8, 11)).toBeNull()
  })

  it('frase que não está na tela: null', () => {
    const empty = document.createElement('div')
    expect(rangeForWords(empty, TRANSCRIPT, WORDS, 5, 6)).toBeNull()
  })
})

describe('readRange and sentenceOfWord', () => {
  it('reads a range that is not the selection (a marked word), without touching the selection', () => {
    const range = rangeForWords(host, TRANSCRIPT, WORDS, 8, 9)!
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(readRange(host, TRANSCRIPT, WORDS, range)).toMatchObject({ text: 'le', first: 2, last: 2, from: 8, to: 9 })
  })

  it('the sentence of a word, or -1 outside the file', () => {
    expect(sentenceOfWord(TRANSCRIPT.sentences, 0)).toBe(0)
    expect(sentenceOfWord(TRANSCRIPT.sentences, 4)).toBe(1)
    expect(sentenceOfWord(TRANSCRIPT.sentences, 9)).toBe(2)
    expect(sentenceOfWord(TRANSCRIPT.sentences, 10)).toBe(-1)
  })
})
