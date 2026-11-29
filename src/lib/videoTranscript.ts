// Transcrição de um vídeo do Library. O arquivo `books/<id>.video.json` guarda as
// palavras com tempo (gravadas pelo job do Mincer); as frases e os parágrafos são
// calculados ao abrir, para acompanhar a língua do item quando o usuário a
// corrige. Funções puras.
import { splitSentences } from './sentences'

export type VideoWordTuple = [text: string, startMs: number, endMs: number]

export interface VideoFile {
  version: 1
  videoId: string
  title: string
  channel: string
  durationSec: number
  language: string
  embeddable: boolean
  dubbed: boolean
  chapters: { startSec: number; title: string }[]
  source: {
    kind: 'author' | 'auto' | 'audio'
    timing: 'word' | 'block'
    punctuation: 'original' | 'ai' | 'none' | 'failed'
    punctuationNote: string | null
    captionLang: string | null
    model: string | null
    fetchedAt: number
  }
  words: VideoWordTuple[]
}

export interface VideoSentence {
  index: number
  text: string // as palavras [from, to) juntadas por um espaço
  start: number // segundos
  end: number // segundos
  from: number // índice da primeira palavra em VideoFile.words
  to: number // índice depois da última (exclusivo)
  paragraph: number
}

export interface VideoParagraph {
  index: number
  start: number // segundos (o da primeira frase)
  first: number // índice da primeira frase
  last: number // índice depois da última frase (exclusivo)
  chapterTitle: string | null // título do capítulo que começa neste parágrafo
}

export interface VideoTranscript {
  sentences: VideoSentence[]
  paragraphs: VideoParagraph[]
  starts: number[] // início de cada frase, para a busca por tempo
}

// Texto sem pontuação: a frase acaba numa pausa deste tamanho (entre o início de
// duas palavras seguidas) e não passa deste número de palavras.
export const PAUSE_SENTENCE_GAP_MS = 800
export const PAUSE_SENTENCE_MAX_WORDS = 30
// Parágrafo novo numa pausa deste tamanho, ou depois de passar deste tamanho.
export const PARAGRAPH_GAP_MS = 1500
export const PARAGRAPH_MAX_CHARS = 700
// Vídeo sem capítulos: uma entrada do Contents a cada tanto.
export const OUTLINE_STEP_SEC = 300
const OUTLINE_LABEL_WORDS = 6

// Nome com que o `yt-dlp` preenche um trecho sem capítulo (o começo do vídeo,
// quando o primeiro capítulo não começa no zero): não é um título do vídeo.
const PLACEHOLDER_CHAPTER = /^<Untitled Chapter \d+>$/

function isPlaceholderChapter(title: string): boolean {
  return PLACEHOLDER_CHAPTER.test(title.trim())
}

// Palavras [from, to) de uma frase.
type WordRange = [from: number, to: number]

const WHITESPACE = /\s/

function isWordTuple(value: unknown): value is VideoWordTuple {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === 'string' &&
    Number.isFinite(value[1]) &&
    Number.isFinite(value[2])
  )
}

// `chapters` e `source` entram na conferência porque o leitor os percorre sem
// perguntar: um arquivo sem eles quebraria a tela em vez de dar a mensagem.
export function parseVideoFile(bytes: Uint8Array): VideoFile {
  let data: Partial<VideoFile> | null = null
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    data = null
  }
  if (
    !data ||
    typeof data !== 'object' ||
    data.version !== 1 ||
    typeof data.videoId !== 'string' ||
    !data.videoId ||
    !Array.isArray(data.words) ||
    !data.words.every(isWordTuple) ||
    !Array.isArray(data.chapters) ||
    !data.source ||
    typeof data.source !== 'object'
  ) {
    throw new Error('This transcript file is not valid.')
  }
  return data as VideoFile
}

// Frases de um texto com pontuação: o `splitSentences` corta o texto corrido e
// cada frase é devolvida às palavras. A palavra pertence à frase em que cai o seu
// primeiro caractere.
function sentenceRangesByText(words: VideoWordTuple[], language: string): WordRange[] {
  const offsets: number[] = []
  let text = ''
  for (const [word] of words) {
    if (text) text += ' '
    offsets.push(text.length)
    text += word
  }

  const ranges: WordRange[] = []
  let from = 0
  // Fecha a frase aberta com as palavras que começam antes de `charStart`.
  const closeBefore = (charStart: number) => {
    let to = from
    while (to < words.length && offsets[to] < charStart) to++
    if (to > from) ranges.push([from, to])
    from = to
  }

  let cursor = 0
  for (const sentence of splitSentences(text, language)) {
    while (cursor < text.length && WHITESPACE.test(text[cursor])) cursor++
    const found = text.startsWith(sentence, cursor) ? cursor : text.indexOf(sentence, cursor)
    const start = found < 0 ? cursor : found
    closeBefore(start)
    cursor = start + sentence.length
  }
  closeBefore(Infinity)
  return ranges
}

// Onde partir [from, to): no maior intervalo entre o início de duas palavras
// seguidas; entre intervalos iguais, o mais perto do meio.
function largestGapCut(words: VideoWordTuple[], from: number, to: number): number {
  const middle = (from + to) / 2
  let cut = from + 1
  let largest = -1
  for (let i = from + 1; i < to; i++) {
    const gap = words[i][1] - words[i - 1][1]
    if (gap > largest || (gap === largest && Math.abs(i - middle) < Math.abs(cut - middle))) {
      largest = gap
      cut = i
    }
  }
  return cut
}

// Frases de um texto sem pontuação: corta nas pausas, e o trecho que passa do
// teto de palavras é partido no maior intervalo de dentro, até caber.
function sentenceRangesByPause(words: VideoWordTuple[]): WordRange[] {
  const ranges: WordRange[] = []
  let from = 0
  for (let i = 1; i <= words.length; i++) {
    if (i < words.length && words[i][1] - words[i - 1][1] < PAUSE_SENTENCE_GAP_MS) continue
    const pending: WordRange[] = [[from, i]]
    while (pending.length > 0) {
      const [a, b] = pending.pop()!
      if (b - a <= PAUSE_SENTENCE_MAX_WORDS) {
        ranges.push([a, b])
        continue
      }
      const cut = largestGapCut(words, a, b)
      // O pedaço da esquerda sai da pilha primeiro: as frases ficam em ordem.
      pending.push([cut, b], [a, cut])
    }
    from = i
  }
  return ranges
}

export function buildVideoTranscript(file: VideoFile, language: string): VideoTranscript {
  const { words, chapters } = file
  const punctuated = file.source.punctuation === 'original' || file.source.punctuation === 'ai'
  const ranges = punctuated ? sentenceRangesByText(words, language) : sentenceRangesByPause(words)

  const sentences: VideoSentence[] = []
  const paragraphs: VideoParagraph[] = []
  let chapter = 0
  let paragraphChars = 0
  for (const [from, to] of ranges) {
    const index = sentences.length
    const text = words
      .slice(from, to)
      .map((word) => word[0])
      .join(' ')
    const start = words[from][1] / 1000

    // O capítulo começa na primeira frase que não começa antes dele. O de nome
    // de preenchimento corta o parágrafo, sem título.
    let startsChapter = false
    let chapterTitle: string | null = null
    while (chapter < chapters.length && start >= chapters[chapter].startSec) {
      startsChapter = true
      chapterTitle = isPlaceholderChapter(chapters[chapter].title) ? null : chapters[chapter].title
      chapter++
    }

    const previous = sentences[index - 1]
    if (
      !previous ||
      startsChapter ||
      words[from][1] - words[previous.to - 1][1] >= PARAGRAPH_GAP_MS ||
      paragraphChars > PARAGRAPH_MAX_CHARS
    ) {
      paragraphs.push({ index: paragraphs.length, start, first: index, last: index, chapterTitle })
      paragraphChars = 0
    }
    const paragraph = paragraphs[paragraphs.length - 1]
    paragraph.last = index + 1
    paragraphChars += (paragraphChars > 0 ? 1 : 0) + text.length

    sentences.push({ index, text, start, end: words[to - 1][2] / 1000, from, to, paragraph: paragraph.index })
  }

  return { sentences, paragraphs, starts: sentences.map((sentence) => sentence.start) }
}

// "01:00" e "1:02:03"; com `pad` falso, "1:00" (a hora nunca leva zero à esquerda).
export function formatClock(seconds: number, pad = true): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const tail = two(total % 60)
  if (hours > 0) return `${hours}:${two(minutes)}:${tail}`
  return `${pad ? two(minutes) : minutes}:${tail}`
}

// Entradas do Contents: os capítulos do vídeo (os de nome de preenchimento ficam
// de fora); sem capítulos, uma a cada OUTLINE_STEP_SEC, com as primeiras palavras
// da primeira frase daquele trecho.
export function outlineEntries(
  file: VideoFile,
  transcript: VideoTranscript,
): { start: number; sentence: number; label: string }[] {
  const { sentences } = transcript
  if (sentences.length === 0) return []

  const chapters = file.chapters.filter((chapter) => !isPlaceholderChapter(chapter.title))
  if (chapters.length > 0) {
    let sentence = 0
    return chapters.map((chapter) => {
      // A primeira frase que não começa antes do capítulo (a última, se não há).
      while (sentence < sentences.length - 1 && sentences[sentence].start < chapter.startSec) sentence++
      return { start: chapter.startSec, sentence, label: chapter.title }
    })
  }

  const entries: { start: number; sentence: number; label: string }[] = []
  let step = -1
  for (const sentence of sentences) {
    const current = Math.floor(sentence.start / OUTLINE_STEP_SEC)
    if (current === step) continue
    step = current
    const shown = file.words
      .slice(sentence.from, Math.min(sentence.to, sentence.from + OUTLINE_LABEL_WORDS))
      .map((word) => word[0])
      .join(' ')
    entries.push({
      start: step * OUTLINE_STEP_SEC,
      sentence: sentence.index,
      label: sentence.to - sentence.from > OUTLINE_LABEL_WORDS ? `${shown}…` : shown,
    })
  }
  return entries
}

// O texto que o chat do leitor recebe: as frases first..last (as que estão na
// tela). Se couberem no orçamento, o trecho é estendido para trás, frase a
// frase, enquanto couber. Faixa que não existe dá ''.
export function passageText(transcript: VideoTranscript, first: number, last: number, budget = 2400): string {
  const { sentences } = transcript
  if (!sentences[first] || !sentences[last] || last < first) return ''
  const parts = sentences.slice(first, last + 1).map((sentence) => sentence.text)
  let length = parts.reduce((sum, part) => sum + part.length, 0) + parts.length - 1
  for (let i = first - 1; i >= 0; i--) {
    const { text } = sentences[i]
    if (length + text.length + 1 > budget) break
    parts.unshift(text)
    length += text.length + 1
  }
  return parts.join(' ')
}

// De onde veio o texto, numa frase.
export function sourceLine(source: VideoFile['source']): string {
  if (source.kind === 'author') return "Transcript from the video's captions, written by its author."
  if (source.kind === 'audio') {
    return source.model ? `Transcribed from the audio by ${source.model}.` : 'Transcribed from the audio.'
  }
  if (source.punctuation === 'original') return 'YouTube automatic captions.'
  if (source.punctuation === 'ai') return 'YouTube automatic captions · punctuation added by AI.'
  return 'YouTube automatic captions, without punctuation.'
}
