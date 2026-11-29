// A seleção do usuário na transcrição de um vídeo, levada às frases e às palavras
// do arquivo, e o caminho inverso. Lê o DOM da transcrição (`TranscriptSheet`):
// um <span data-s> por frase, em ordem, cada um com um único nó de texto igual a
// `sentence.text`, que é a junção das palavras da frase com um espaço.
import type { VideoSentence, VideoTranscript, VideoWordTuple } from './videoTranscript'

export interface VideoSelection {
  // O texto da transcrição entre as pontas da seleção, sem espaço nas pontas. Um
  // título de capítulo dentro da seleção não entra: não é fala do vídeo.
  text: string
  // Primeira e última frase que a seleção toca.
  first: number
  last: number
  // Palavras de `VideoFile.words` que a seleção toca (`to` exclusivo).
  from: number
  to: number
  // Retângulo da seleção, em coordenadas da janela.
  rect: DOMRect
}

const WHITESPACE = /\s/

// Onde a palavra `index` começa no texto da frase.
function wordStart(sentence: VideoSentence, words: VideoWordTuple[], index: number): number {
  let start = 0
  for (let i = sentence.from; i < index; i++) start += words[i][0].length + 1
  return start
}

// A palavra da frase que contém o caractere `offset` do texto dela. Uma palavra
// pode ter um espaço dentro (o sinal de pontuação solto fica colado a ela).
function wordAt(sentence: VideoSentence, words: VideoWordTuple[], offset: number): number {
  let end = -1
  for (let i = sentence.from; i < sentence.to; i++) {
    end += words[i][0].length + 1
    if (offset < end) return i
  }
  return sentence.to - 1
}

// A frase que contém a palavra `word`; -1 se nenhuma.
export function sentenceOfWord(sentences: VideoSentence[], word: number): number {
  let low = 0
  let high = sentences.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (word < sentences[mid].from) high = mid - 1
    else if (word >= sentences[mid].to) low = mid + 1
    else return mid
  }
  return -1
}

// A seleção atual, se ela toca alguma frase da transcrição em `sheet`. Uma ponta
// fora de frase (num título, no espaço entre duas frases, no cabeçalho) é levada
// à frase vizinha de dentro da seleção. `null` sem seleção, ou se ela não cobre
// texto de nenhuma frase.
export function readSelection(
  sheet: HTMLElement,
  transcript: VideoTranscript,
  words: VideoWordTuple[],
): VideoSelection | null {
  const selection = sheet.ownerDocument.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  return readRange(sheet, transcript, words, selection.getRangeAt(0))
}

// O mesmo que `readSelection`, para um `Range` qualquer da transcrição (o de uma
// palavra marcada, por exemplo).
export function readRange(
  sheet: HTMLElement,
  transcript: VideoTranscript,
  words: VideoWordTuple[],
  range: Range,
): VideoSelection | null {
  const { sentences } = transcript
  const spans = sheet.querySelectorAll('[data-s]')
  if (spans.length === 0 || spans.length !== sentences.length) return null

  // A primeira frase que não acaba antes do começo da seleção e a última que não
  // começa depois do fim dela. As frases estão em ordem no documento.
  let low = 0
  let high = spans.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (range.comparePoint(spans[mid], spans[mid].childNodes.length) < 0) low = mid + 1
    else high = mid
  }
  let first = low
  high = spans.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (range.comparePoint(spans[mid], 0) > 0) high = mid
    else low = mid + 1
  }
  let last = low - 1
  if (first > last) return null

  // Deslocamento de uma ponta da seleção no texto da frase `index`; a ponta que
  // está fora da frase fica na borda dela (`outside`).
  const offsetAt = (index: number, node: Node, offset: number, outside: number): number => {
    const span = spans[index]
    if (node === span.firstChild) return offset
    if (node === span) return offset > 0 ? sentences[index].text.length : 0
    return outside
  }
  let a = offsetAt(first, range.startContainer, range.startOffset, 0)
  let b = offsetAt(last, range.endContainer, range.endOffset, sentences[last].text.length)

  // O pedaço da frase `i` que a seleção cobre. A frase de ponta sem nenhum
  // caractere coberto (a seleção acaba no começo dela, ou começa no fim) sai.
  const part = (i: number) => sentences[i].text.slice(i === first ? a : 0, i === last ? b : undefined)
  while (first <= last && part(first).trim() === '') {
    first++
    a = 0
  }
  while (last >= first && part(last).trim() === '') {
    last--
    if (last >= first) b = sentences[last].text.length
  }
  if (first > last) return null

  const head = sentences[first].text
  while (WHITESPACE.test(head[a])) a++
  const tail = sentences[last].text
  while (WHITESPACE.test(tail[b - 1])) b--

  const parts: string[] = []
  for (let i = first; i <= last; i++) parts.push(part(i))
  return {
    text: parts.join(' '),
    first,
    last,
    from: wordAt(sentences[first], words, a),
    to: wordAt(sentences[last], words, b - 1) + 1,
    rect: range.getBoundingClientRect(),
  }
}

// O `Range` das palavras [from, to) no DOM da transcrição: o caminho inverso de
// `readSelection`. `null` se as palavras não existem ou as frases delas não estão
// em `sheet`.
export function rangeForWords(
  sheet: HTMLElement,
  transcript: VideoTranscript,
  words: VideoWordTuple[],
  from: number,
  to: number,
): Range | null {
  if (!(from >= 0 && to > from && to <= words.length)) return null
  const { sentences } = transcript
  const first = sentenceOfWord(sentences, from)
  const last = sentenceOfWord(sentences, to - 1)
  if (first < 0 || last < 0) return null
  const startNode = sheet.querySelector(`[data-s="${first}"]`)?.firstChild
  const endNode = sheet.querySelector(`[data-s="${last}"]`)?.firstChild
  if (!startNode || !endNode) return null
  const range = sheet.ownerDocument.createRange()
  range.setStart(startNode, wordStart(sentences[first], words, from))
  range.setEnd(endNode, wordStart(sentences[last], words, to - 1) + words[to - 1][0].length)
  return range
}
