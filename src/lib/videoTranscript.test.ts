import { describe, expect, it } from 'vitest'
import {
  OUTLINE_STEP_SEC,
  PARAGRAPH_MAX_CHARS,
  PAUSE_SENTENCE_MAX_WORDS,
  buildVideoTranscript,
  formatClock,
  outlineEntries,
  parseVideoFile,
  passageText,
  sourceLine,
  type VideoFile,
  type VideoWordTuple,
} from './videoTranscript'

// Todo texto, título, canal e id daqui é inventado.

// Palavras em passo fixo: cada uma começa `step` ms depois da anterior.
function timed(text: string, startMs = 0, step = 400): VideoWordTuple[] {
  return text.split(' ').map((word, i) => [word, startMs + i * step, startMs + i * step + step - 40])
}

function source(patch: Partial<VideoFile['source']> = {}): VideoFile['source'] {
  return {
    kind: 'auto',
    timing: 'word',
    punctuation: 'ai',
    punctuationNote: null,
    captionLang: 'fr-orig',
    model: 'example/punctuation-model',
    fetchedAt: 1795800000000,
    ...patch,
  }
}

function file(words: VideoWordTuple[], patch: Partial<VideoFile> = {}): VideoFile {
  return {
    version: 1,
    videoId: 'EXAMPLEID01',
    title: 'Le pain du matin, pas à pas',
    channel: 'Atelier Ardoise',
    durationSec: 162,
    language: 'fr',
    embeddable: true,
    dubbed: false,
    chapters: [],
    source: source(),
    words,
    ...patch,
  }
}

const unpunctuated = (words: VideoWordTuple[], punctuation: 'none' | 'failed' = 'none') =>
  file(words, { source: source({ punctuation, model: null }) })

function bytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
}

const wordRanges = (f: VideoFile, language = 'fr') =>
  buildVideoTranscript(f, language).sentences.map((s) => [s.from, s.to])

describe('parseVideoFile', () => {
  it('lê o arquivo gravado pelo job', () => {
    const original = file(timed('Bonjour à tous.', 4000), {
      chapters: [{ startSec: 0, title: "Avant l'aube" }],
    })
    expect(parseVideoFile(bytes(original))).toEqual(original)
  })

  it('recusa o que não é um arquivo de transcrição da versão 1', () => {
    const valid = file(timed('Bonjour à tous.'))
    const invalid: unknown[] = [
      'isto não é JSON',
      '[]',
      'null',
      { ...valid, version: 2 },
      { ...valid, videoId: '' },
      { ...valid, videoId: undefined },
      { ...valid, words: 'Bonjour à tous.' },
      { ...valid, words: [['Bonjour', 0]] },
      { ...valid, words: [['Bonjour', '0', '300']] },
      { ...valid, words: [[7, 0, 300]] },
      { ...valid, chapters: undefined },
      { ...valid, source: undefined },
    ]
    for (const value of invalid) {
      expect(() => parseVideoFile(bytes(value))).toThrow('This transcript file is not valid.')
    }
    // Bytes que não são UTF-8.
    expect(() => parseVideoFile(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]))).toThrow('This transcript file is not valid.')
  })
})

describe('buildVideoTranscript com pontuação', () => {
  it('dá a cada frase o texto, o tempo e as palavras dela', () => {
    const words = timed("Bonjour à tous. Aujourd'hui on prépare le pain du matin. La pâte repose une heure.", 4000)
    const transcript = buildVideoTranscript(file(words), 'fr')
    expect(transcript.sentences).toEqual([
      { index: 0, text: 'Bonjour à tous.', start: 4, end: 5.16, from: 0, to: 3, paragraph: 0 },
      { index: 1, text: "Aujourd'hui on prépare le pain du matin.", start: 5.2, end: 7.96, from: 3, to: 10, paragraph: 0 },
      { index: 2, text: 'La pâte repose une heure.', start: 8, end: 9.96, from: 10, to: 15, paragraph: 0 },
    ])
    expect(transcript.starts).toEqual([4, 5.2, 8])
    expect(transcript.paragraphs).toEqual([{ index: 0, start: 4, first: 0, last: 3, chapterTitle: null }])
  })

  it('o sinal solto, colado à palavra por um espaço, fica na frase da palavra', () => {
    const words: VideoWordTuple[] = [
      ['Bonjour !', 0, 300],
      ['Ça', 400, 700],
      ['va', 800, 1100],
      ['bien ?', 1200, 1500],
      ['Oui.', 1600, 1900],
    ]
    const transcript = buildVideoTranscript(file(words), 'fr')
    expect(transcript.sentences.map((s) => s.text)).toEqual(['Bonjour !', 'Ça va bien ?', 'Oui.'])
    expect(transcript.sentences.map((s) => [s.from, s.to])).toEqual([
      [0, 1],
      [1, 4],
      [4, 5],
    ])
  })

  it('a abreviação não corta a frase', () => {
    const words = timed('Le Dr. Morel apporte la farine. Nous attendons.')
    const transcript = buildVideoTranscript(file(words), 'fr')
    expect(transcript.sentences.map((s) => s.text)).toEqual(['Le Dr. Morel apporte la farine.', 'Nous attendons.'])
    expect(transcript.sentences[0]).toMatchObject({ from: 0, to: 6 })
  })

  it('toda palavra cai numa frase, em ordem, e o texto da frase é o das palavras', () => {
    const words = timed('Bonjour à tous. On commence tôt, vers cinq heures. Le four chauffe déjà.')
    const transcript = buildVideoTranscript(file(words), 'fr')
    expect(transcript.sentences[0].from).toBe(0)
    transcript.sentences.forEach((sentence, i) => {
      const next = transcript.sentences[i + 1]
      expect(sentence.to).toBe(next ? next.from : words.length)
      expect(sentence.text).toBe(
        words
          .slice(sentence.from, sentence.to)
          .map((w) => w[0])
          .join(' '),
      )
    })
  })

  it('abre parágrafo na pausa longa e no começo de um capítulo', () => {
    const words = [
      ...timed('Bonjour à tous.', 4000),
      // 400 ms depois do início da última palavra: o mesmo parágrafo.
      ...timed('On commence tôt.', 5200),
      // 2 s depois do início de "tôt.": parágrafo novo.
      ...timed('Le four chauffe.', 8000),
      // O capítulo "Le levain" começa aqui.
      ...timed('Voici le levain.', 60000),
      ...timed('Il a trois jours.', 61200),
    ]
    const chapters = [
      { startSec: 0, title: "Avant l'aube" },
      { startSec: 60, title: 'Le levain' },
    ]
    const transcript = buildVideoTranscript(file(words, { chapters }), 'fr')
    expect(transcript.paragraphs).toEqual([
      { index: 0, start: 4, first: 0, last: 2, chapterTitle: "Avant l'aube" },
      { index: 1, start: 8, first: 2, last: 3, chapterTitle: null },
      { index: 2, start: 60, first: 3, last: 5, chapterTitle: 'Le levain' },
    ])
    expect(transcript.sentences.map((s) => s.paragraph)).toEqual([0, 0, 1, 2, 2])
  })

  it('o capítulo que começa no meio de uma frase abre na frase seguinte', () => {
    const words = [...timed('Bonjour à tous.', 58000, 1000), ...timed('Voici le levain.', 61000, 400)]
    const chapters = [
      { startSec: 0, title: "Avant l'aube" },
      { startSec: 60, title: 'Le levain' },
    ]
    const transcript = buildVideoTranscript(file(words, { chapters }), 'fr')
    expect(transcript.paragraphs.map((p) => [p.first, p.chapterTitle])).toEqual([
      [0, "Avant l'aube"],
      [1, 'Le levain'],
    ])
  })

  it('o capítulo com nome de preenchimento corta o parágrafo, sem virar título', () => {
    // Tudo em sequência, sem pausa: só os capítulos abrem parágrafo.
    const words = timed('Bonjour à tous. On commence tôt. Voici le levain. Il a trois jours.', 4000)
    const chapters = [
      { startSec: 0, title: '<Untitled Chapter 1>' },
      { startSec: 5.2, title: 'Le levain' },
      { startSec: 6.4, title: ' <Untitled Chapter 12> ' },
    ]
    const transcript = buildVideoTranscript(file(words, { chapters }), 'fr')
    expect(transcript.paragraphs).toEqual([
      { index: 0, start: 4, first: 0, last: 1, chapterTitle: null },
      { index: 1, start: 5.2, first: 1, last: 2, chapterTitle: 'Le levain' },
      { index: 2, start: 6.4, first: 2, last: 4, chapterTitle: null },
    ])
  })

  it('um título que só lembra o nome de preenchimento continua sendo título', () => {
    const words = timed('Bonjour à tous.', 4000)
    for (const title of ['Untitled Chapter 1', '<Untitled Chapter>', 'Le <Untitled Chapter 1> du matin']) {
      const transcript = buildVideoTranscript(file(words, { chapters: [{ startSec: 0, title }] }), 'fr')
      expect(transcript.paragraphs[0].chapterTitle).toBe(title)
    }
  })

  it('fecha o parágrafo que passou do tamanho', () => {
    const words = timed(Array(60).fill('La pâte repose encore un peu.').join(' '))
    const transcript = buildVideoTranscript(file(words), 'fr')
    expect(transcript.paragraphs.length).toBeGreaterThan(1)
    const chars = (first: number, last: number) =>
      transcript.sentences
        .slice(first, last)
        .map((s) => s.text)
        .join(' ').length
    for (const paragraph of transcript.paragraphs.slice(0, -1)) {
      expect(chars(paragraph.first, paragraph.last)).toBeGreaterThan(PARAGRAPH_MAX_CHARS)
      expect(chars(paragraph.first, paragraph.last - 1)).toBeLessThanOrEqual(PARAGRAPH_MAX_CHARS)
    }
  })

  it('sem palavras, não há frases', () => {
    expect(buildVideoTranscript(file([]), 'fr')).toEqual({ sentences: [], paragraphs: [], starts: [] })
  })
})

describe('buildVideoTranscript sem pontuação', () => {
  it('corta a frase na pausa', () => {
    const words = [
      ...timed('bonjour à tous', 0, 300),
      // 800 ms depois do início de "tous": frase nova.
      ...timed('on prépare le pain', 1400, 300),
      // 700 ms: a mesma frase.
      ...timed('la pâte repose', 3000, 300),
    ]
    const transcript = buildVideoTranscript(unpunctuated(words), 'fr')
    expect(transcript.sentences.map((s) => s.text)).toEqual(['bonjour à tous', 'on prépare le pain la pâte repose'])
    expect(transcript.sentences[1]).toMatchObject({ start: 1.4, end: 3.86, from: 3, to: 10, paragraph: 0 })
  })

  it('parte o trecho longo no maior intervalo de dentro, até caber', () => {
    const words: VideoWordTuple[] = []
    let at = 0
    for (let i = 0; i < 70; i++) {
      // Intervalos maiores (ainda abaixo da pausa) antes das palavras 20 e 50.
      at += i === 20 ? 600 : i === 50 ? 500 : 300
      words.push([`mot${i}`, at, at + 200])
    }
    expect(wordRanges(unpunctuated(words))).toEqual([
      [0, 20],
      [20, 50],
      [50, 70],
    ])
  })

  it('com intervalos iguais, parte perto do meio', () => {
    const words = timed(Array(40).fill('mot').join(' '), 0, 300)
    const ranges = wordRanges(unpunctuated(words))
    expect(ranges).toEqual([
      [0, 20],
      [20, 40],
    ])
    for (const [from, to] of ranges) expect(to - from).toBeLessThanOrEqual(PAUSE_SENTENCE_MAX_WORDS)
  })

  it('o passe de pontuação descartado também corta por pausa, não pelos sinais', () => {
    const words = [...timed('Bonjour. à tous', 0, 300), ...timed('on prépare', 2000, 300)]
    const transcript = buildVideoTranscript(unpunctuated(words, 'failed'), 'fr')
    expect(transcript.sentences.map((s) => s.text)).toEqual(['Bonjour. à tous', 'on prépare'])
  })
})

describe('outlineEntries', () => {
  it('com capítulos, uma entrada por capítulo, na primeira frase dele', () => {
    const words = [
      ...timed('Bonjour à tous.', 4000),
      ...timed('Voici le levain.', 60000),
      ...timed('Il a trois jours.', 61200),
    ]
    const f = file(words, {
      chapters: [
        { startSec: 0, title: "Avant l'aube" },
        { startSec: 60, title: 'Le levain' },
        { startSec: 150, title: 'Au four' },
      ],
    })
    expect(outlineEntries(f, buildVideoTranscript(f, 'fr'))).toEqual([
      { start: 0, sentence: 0, label: "Avant l'aube" },
      { start: 60, sentence: 1, label: 'Le levain' },
      // Capítulo sem fala depois dele: fica na última frase.
      { start: 150, sentence: 2, label: 'Au four' },
    ])
  })

  it('o capítulo com nome de preenchimento não entra', () => {
    const words = [
      ...timed('Bonjour à tous.', 4000),
      ...timed('Voici le levain.', 60000),
      ...timed('Il a trois jours.', 61200),
    ]
    const f = file(words, {
      chapters: [
        { startSec: 0, title: '<Untitled Chapter 1>' },
        { startSec: 60, title: 'Le levain' },
      ],
    })
    expect(outlineEntries(f, buildVideoTranscript(f, 'fr'))).toEqual([{ start: 60, sentence: 1, label: 'Le levain' }])
  })

  it('só com capítulos de preenchimento, vale a entrada a cada cinco minutos', () => {
    const words = [...timed('Bonjour à tous.', 4000), ...timed('Le four est chaud.', 310000)]
    const f = file(words, { chapters: [{ startSec: 0, title: '<Untitled Chapter 1>' }] })
    expect(outlineEntries(f, buildVideoTranscript(f, 'fr'))).toEqual([
      { start: 0, sentence: 0, label: 'Bonjour à tous.' },
      { start: 300, sentence: 1, label: 'Le four est chaud.' },
    ])
  })

  it('sem capítulos, uma entrada a cada cinco minutos com as primeiras palavras', () => {
    const words = [
      ...timed("Bonjour à tous, aujourd'hui on prépare le pain du matin.", 4000),
      ...timed('La pâte repose.', 290000),
      ...timed('Le four est chaud.', 310000),
      // Nenhuma frase começa entre 10:00 e 15:00.
      ...timed('Voilà, le pain est prêt.', 905000),
    ]
    const f = file(words)
    expect(OUTLINE_STEP_SEC).toBe(300)
    expect(outlineEntries(f, buildVideoTranscript(f, 'fr'))).toEqual([
      { start: 0, sentence: 0, label: "Bonjour à tous, aujourd'hui on prépare…" },
      { start: 300, sentence: 2, label: 'Le four est chaud.' },
      { start: 900, sentence: 3, label: 'Voilà, le pain est prêt.' },
    ])
  })

  it('sem frases, não há entradas', () => {
    const f = file([], { chapters: [{ startSec: 0, title: "Avant l'aube" }] })
    expect(outlineEntries(f, buildVideoTranscript(f, 'fr'))).toEqual([])
  })
})

describe('formatClock', () => {
  it('abaixo de uma hora, minutos e segundos', () => {
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(60)).toBe('01:00')
    expect(formatClock(83)).toBe('01:23')
    expect(formatClock(59.9)).toBe('00:59')
  })

  it('sem o zero à esquerda', () => {
    expect(formatClock(13, false)).toBe('0:13')
    expect(formatClock(60, false)).toBe('1:00')
    expect(formatClock(730, false)).toBe('12:10')
  })

  it('acima de uma hora, a hora sem zero à esquerda', () => {
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatClock(3723, false)).toBe('1:02:03')
    expect(formatClock(36000)).toBe('10:00:00')
  })

  it('valor inválido vira zero', () => {
    expect(formatClock(-5)).toBe('00:00')
    expect(formatClock(Number.NaN)).toBe('00:00')
  })
})

describe('sourceLine', () => {
  it('diz de onde veio o texto', () => {
    expect(sourceLine(source({ kind: 'author', timing: 'block', punctuation: 'original', model: null }))).toBe(
      "Transcript from the video's captions, written by its author.",
    )
    expect(sourceLine(source({ punctuation: 'original', model: null }))).toBe('YouTube automatic captions.')
    expect(sourceLine(source({ punctuation: 'ai' }))).toBe('YouTube automatic captions · punctuation added by AI.')
    expect(sourceLine(source({ punctuation: 'none', model: null }))).toBe(
      'YouTube automatic captions, without punctuation.',
    )
    expect(sourceLine(source({ punctuation: 'failed' }))).toBe('YouTube automatic captions, without punctuation.')
    expect(
      sourceLine(source({ kind: 'audio', punctuation: 'original', captionLang: null, model: 'example/speech-model' })),
    ).toBe('Transcribed from the audio by example/speech-model.')
    expect(sourceLine(source({ kind: 'audio', punctuation: 'original', captionLang: null, model: null }))).toBe(
      'Transcribed from the audio.',
    )
  })
})

describe('passageText', () => {
  // Cinco frases, de 14, 18, 20, 21 e 20 caracteres.
  const transcript = buildVideoTranscript(
    file([
      ...timed('Un pain chaud.', 0),
      ...timed('Deux pains tièdes.', 2000),
      ...timed('Trois miches rondes.', 4000),
      ...timed('Quatre fours éteints.', 6000),
      ...timed('Cinq heures sonnent.', 8000),
    ]),
    'fr',
  )

  it('o trecho pedido, estendido para trás enquanto cabe no orçamento', () => {
    expect(transcript.sentences).toHaveLength(5)
    // Sem folga para mais nada: só as frases pedidas.
    expect(passageText(transcript, 2, 3, 42)).toBe('Trois miches rondes. Quatre fours éteints.')
    // Cabe mais uma frase (18 letras e o espaço), e não a seguinte.
    expect(passageText(transcript, 2, 3, 61)).toBe('Deux pains tièdes. Trois miches rondes. Quatre fours éteints.')
    expect(passageText(transcript, 2, 3, 60)).toBe('Trois miches rondes. Quatre fours éteints.')
    // Com o orçamento padrão cabe tudo o que vem antes; o que vem depois não entra.
    expect(passageText(transcript, 2, 3)).toBe(
      'Un pain chaud. Deux pains tièdes. Trois miches rondes. Quatre fours éteints.',
    )
  })

  it('o trecho na tela maior que o orçamento vai inteiro, sem nada antes', () => {
    expect(passageText(transcript, 1, 4, 10)).toBe(
      'Deux pains tièdes. Trois miches rondes. Quatre fours éteints. Cinq heures sonnent.',
    )
  })

  it('do começo da transcrição não há o que acrescentar', () => {
    expect(passageText(transcript, 0, 0)).toBe('Un pain chaud.')
  })

  it('faixa que não existe dá vazio', () => {
    expect(passageText(transcript, 3, 2)).toBe('')
    expect(passageText(transcript, -1, 2)).toBe('')
    expect(passageText(transcript, 0, 9)).toBe('')
  })
})
