// "Add video" do Library: o vídeo entra na fila do Mincer como um item
// `youtube_study` (o job roda no Rust, grava `books/<id>.video.json`) e, pronto,
// vira um livro de formato `video`. Os itens só aparecem no Library.
import { invoke } from '@tauri-apps/api/core'
import type { VideoBook } from '../types'
import { storage } from '../storage'
import { booksDeleteFile, booksReadFile } from './books'
import { languageName } from './language'
import { detectLanguage } from './languageDetect'
import { getTranslateModel } from './languageSettings'
import {
  emitMincerChanged,
  mincerDelete,
  splitMincerError,
  type MincerProgress,
  type MincerStatus,
} from './mincer'
import { parseVideoFile, type VideoFile } from './videoTranscript'
import { canonicalWatchUrl, parseYoutubeLink } from './youtubeLink'

export type VideoStudyOutcome = 'ready' | 'no_captions' | 'other_language' | 'choose_language' | 'live'

export interface VideoStudyMeta {
  videoId: string
  title: string
  channel: string
  durationSec: number
  language: string
  embeddable: boolean
  chapters: { startSec: number; title: string }[]
}

export interface VideoStudyItem {
  id: string
  title: string
  url: string
  status: MincerStatus
  stage: string | null
  progressCurrent: number
  progressTotal: number
  error: string | null
  createdAt: number
  request: { mode: 'captions' | 'audio'; captionLang: string | null; startSec: number }
  video: VideoStudyMeta | null
  outcome: VideoStudyOutcome | null
  languages: string[]
  // Caminho absoluto de books/<id>.video.json (exista ou não).
  filePath: string
}

export interface VideoStudyStartInput {
  url: string
  startSec: number
  punctuationModel: string | null
}

export interface VideoStudyRetryRequest {
  mode: 'captions' | 'audio'
  captionLang: string | null
  punctuationModel: string | null
  transcriptionModel: string | null
}

export function videoStudyStart(input: VideoStudyStartInput): Promise<string> {
  return invoke<string>('video_study_start', { input })
}

export function videoStudyList(): Promise<VideoStudyItem[]> {
  return invoke<VideoStudyItem[]>('video_study_list')
}

export function videoStudyRetry(id: string, request: VideoStudyRetryRequest): Promise<void> {
  return invoke('video_study_retry', { id, request })
}

export type AddVideoResult =
  | { ok: true; id: string; fromPlaylist: boolean }
  | { ok: false; message: string; openBookId?: string }

const LINK_ERRORS = {
  invalid: "That doesn't look like a YouTube video link.",
  playlist: "That's a playlist link. Paste the link of one video.",
  shorts: "Shorts can't be added.",
}

function videoIdOf(url: string): string | null {
  const link = parseYoutubeLink(url)
  return link.ok ? link.videoId : null
}

// Do link colado ao item na fila. Um vídeo que já está no Library, ou que já
// está sendo adicionado, não entra de novo. A linha terminada do mesmo vídeo (ao
// vivo, sem legenda, com erro…) dá lugar ao item novo; a do modo áudio e a
// pronta à espera do registro ficam, porque o `Try again` dela reaproveita o
// que já foi feito (no áudio, os pedaços já transcritos, que são pagos).
export async function addVideoToLibrary(input: string): Promise<AddVideoResult> {
  const link = parseYoutubeLink(input)
  if (!link.ok) return { ok: false, message: LINK_ERRORS[link.reason] }
  try {
    const [books, items] = await Promise.all([storage.getBooks(), videoStudyList()])
    const existing = books.find((book) => book.format === 'video' && book.videoId === link.videoId)
    if (existing) {
      return { ok: false, message: `Already in your Library: ${existing.title}.`, openBookId: existing.id }
    }
    // O item cancelado está de saída (o `useVideoStudy` o remove).
    const same = items.filter((item) => item.status !== 'cancelled' && videoIdOf(item.url) === link.videoId)
    if (same.some((item) => item.status === 'queued' || item.status === 'running')) {
      return { ok: false, message: 'This video is already being added.' }
    }
    if (same.some((item) => item.request.mode === 'audio' || (item.status === 'done' && item.outcome === 'ready'))) {
      return { ok: false, message: 'This video is already in the Library list. Choose what to do on its row.' }
    }
    for (const old of same) await removeStudyItem(old)
    const id = await videoStudyStart({
      url: canonicalWatchUrl(link.videoId),
      startSec: link.startSec,
      punctuationModel: getTranslateModel(),
    })
    void emitMincerChanged()
    return { ok: true, id, fromPlaylist: link.fromPlaylist }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

// Amostra para a detecção de língua, quando o arquivo não diz qual é.
const LANGUAGE_SAMPLE_CHARS = 3000

function sampleText(file: VideoFile): string {
  let text = ''
  for (const [word] of file.words) {
    if (text.length >= LANGUAGE_SAMPLE_CHARS) break
    text += text ? ` ${word}` : word
  }
  return text.slice(0, LANGUAGE_SAMPLE_CHARS)
}

// Item pronto (`done` + `ready`) → livro do Library. O id do livro é o do item.
// `null` quando o livro já existe: o item só sobrou na fila (a remoção falhou
// depois de o livro gravado), e regravar o livro zeraria a posição e a data de
// abertura dele. Aí só a limpeza termina, e repetir é inofensivo.
export async function registerVideoBook(
  item: VideoStudyItem,
): Promise<{ book: VideoBook; file: VideoFile } | null> {
  const books = await storage.getBooks()
  if (books.some((existing) => existing.id === item.id)) {
    await mincerDelete(item.id)
    void emitMincerChanged()
    return null
  }
  const file = parseVideoFile(await booksReadFile(item.filePath))
  // O `t=` do link pode passar do fim do vídeo.
  const resumeSec = file.durationSec > 0 ? Math.min(item.request.startSec, file.durationSec) : item.request.startSec
  const book: VideoBook = {
    id: item.id,
    format: 'video',
    title: file.title || item.title,
    author: file.channel || null,
    filePath: item.filePath,
    totalPages: Math.max(1, Math.round(file.durationSec)),
    lastPage: Math.max(1, Math.round(resumeSec)),
    addedAt: item.createdAt,
    lastOpenedAt: null,
    zoom: 1,
    language: file.language || detectLanguage(sampleText(file)) || '',
    videoId: file.videoId,
    resumeSec,
  }
  await storage.saveBook(book)
  await mincerDelete(item.id)
  void emitMincerChanged()
  return { book, file }
}

// O que o aviso de "pronto" diz além da língua: o que muda no uso do vídeo.
export function readyNotes(file: VideoFile): string[] {
  const notes: string[] = []
  if (file.embeddable === false) {
    notes.push("Transcript only: its owner doesn't allow playing it in other apps.")
  }
  if (file.source.punctuation === 'none') notes.push('Automatic captions without punctuation.')
  if (file.source.punctuation === 'failed') notes.push('The punctuation added by AI was discarded.')
  if (file.dubbed) notes.push('This video has more than one audio track.')
  return notes
}

// Tira da fila um item que não virou livro (cancelado, sem legenda, com erro), e
// o arquivo da transcrição, se ele chegou a ser gravado.
export async function removeStudyItem(item: VideoStudyItem): Promise<void> {
  await booksDeleteFile(item.filePath)
  await mincerDelete(item.id)
  void emitMincerChanged()
}

// Em que pé está a linha do item na tabela do Library.
export type StudyLineState =
  | 'queued'
  | 'running'
  | 'finishing'
  | 'register_error'
  | 'no_captions'
  | 'other_language'
  | 'choose_language'
  | 'live'
  | 'error'
  | 'interrupted'

// `registerFailed`: o item ficou pronto, mas o registro do livro falhou.
export function studyLineState(item: VideoStudyItem, registerFailed: boolean): StudyLineState {
  switch (item.status) {
    case 'queued':
    case 'running':
    case 'interrupted':
      return item.status
    case 'done':
      if (item.outcome === 'ready') return registerFailed ? 'register_error' : 'finishing'
      return item.outcome ?? 'error'
    default:
      return 'error'
  }
}

// Faixas de legenda oferecidas na linha de `other_language`.
export const CAPTION_CHOICES_MAX = 3

// Nome da língua de uma faixa de legenda: "fr-orig" dá "French".
export function captionLanguageName(key: string): string {
  return languageName(key.replace(/-orig$/, ''))
}

// "English", "English and Spanish", "English, Spanish, German and 2 more".
function listNames(names: string[]): string {
  const shown = names.slice(0, CAPTION_CHOICES_MAX)
  const more = names.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more`
  if (shown.length < 2) return shown.join('')
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

// O que a linha precisa saber para oferecer a transcrição do áudio.
export interface AudioSetup {
  hasKey: boolean
  // Modelo de transcrição do Settings › Mincer.
  model: string | null
  // Preço do modelo no catálogo; null quando não se sabe.
  pricePerSecond: number | null
}

// "Transcribe audio": falta a chave, falta o modelo, ou dá para pedir, com o
// tempo estimado da espera e o custo (null sem preço conhecido).
export type AudioOffer =
  | { kind: 'no_key' }
  | { kind: 'no_model' }
  | { kind: 'ready'; minutes: number; cost: string | null }

// Espera estimada: cerca de um minuto a cada quatro de vídeo, no mínimo dois.
export function audioMinutes(durationSec: number): number {
  return Math.max(2, Math.round(durationSec / 240))
}

// "about $0.12" ou "less than $0.01"; null sem preço ou sem duração.
export function audioCostText(pricePerSecond: number | null, durationSec: number): string | null {
  if (pricePerSecond === null || !(durationSec > 0)) return null
  const cost = pricePerSecond * durationSec
  return cost < 0.01 ? 'less than $0.01' : `about $${cost.toFixed(2)}`
}

export function audioOffer(item: VideoStudyItem, setup: AudioSetup): AudioOffer {
  if (!setup.hasKey) return { kind: 'no_key' }
  if (!setup.model) return { kind: 'no_model' }
  const durationSec = item.video?.durationSec ?? 0
  return {
    kind: 'ready',
    minutes: audioMinutes(durationSec),
    cost: audioCostText(setup.pricePerSecond, durationSec),
  }
}

// Dica do botão "Transcribe audio": o custo, ou de onde ele depende.
export function audioCostTitle(cost: string | null): string {
  return cost
    ? `Costs ${cost} with the transcription model chosen in Settings › Mincer.`
    : 'The cost depends on the transcription model (Settings › Mincer).'
}

function noCaptionsText(audio: AudioOffer | null): string {
  const none = 'No captions for this video.'
  switch (audio?.kind) {
    case undefined:
      return none
    case 'no_key':
      return `${none} To transcribe the audio, add your OpenRouter key in Settings.`
    case 'no_model':
      return `${none} To transcribe the audio, choose a transcription model in Settings › Mincer.`
    case 'ready':
      return `${none} Monet can transcribe the audio: about ${audio.minutes} min${audio.cost ? `, ${audio.cost}` : ''}.`
  }
}

const STAGE_TEXT: Record<string, string> = {
  video_info: 'Getting video details…',
  captions: 'Getting captions…',
  punctuating: 'Adding punctuation…',
  extracting: 'Preparing the audio…',
  splitting: 'Preparing the audio…',
}

// Etapa em curso, com o avanço do download e dos pedaços do áudio.
function runningText(item: VideoStudyItem, progress: MincerProgress | null): string {
  const stage = progress?.stage ?? item.stage ?? ''
  const current = progress?.current ?? item.progressCurrent
  const total = progress?.total ?? item.progressTotal
  if (stage === 'downloading') {
    return `Downloading the audio · ${total > 0 ? Math.round((current / total) * 100) : 0}%`
  }
  if (stage === 'transcribing') {
    return total > 0
      ? `Transcribing the audio · ${Math.min(current + 1, total)} of ${total}`
      : 'Transcribing the audio…'
  }
  return STAGE_TEXT[stage] ?? 'Preparing…'
}

// O texto da linha do item. `progress` é o último evento do job (a etapa da
// lista pode estar atrasada). `audio` é a oferta de transcrever o áudio, que só
// muda a linha de `no_captions`.
export function studyLineText(
  item: VideoStudyItem,
  progress: MincerProgress | null,
  registerFailed = false,
  audio: AudioOffer | null = null,
): string {
  switch (studyLineState(item, registerFailed)) {
    case 'queued':
      return 'Waiting in the Mincer queue…'
    case 'running':
      return runningText(item, progress)
    case 'finishing':
      return 'Finishing…'
    case 'register_error':
      return "Couldn't read the transcript file."
    case 'no_captions':
      return noCaptionsText(audio)
    case 'other_language': {
      const names = listNames([...new Set(item.languages.map(captionLanguageName))])
      const spoken = item.video?.language
      return `Captions only in ${names}.${spoken ? ` The video is in ${languageName(spoken)}.` : ''}`
    }
    case 'choose_language':
      return 'This video has audio in more than one language. Choose the one you want to study.'
    case 'live':
      return "Live streams can't be added. Try again when the stream has ended and been saved."
    case 'error':
      return item.error ? splitMincerError(item.error).message : "This video couldn't be added."
    case 'interrupted':
      return 'Monet was closed while this video was being prepared.'
  }
}
