import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from '../types'
import type { VideoFile, VideoWordTuple } from './videoTranscript'

// O storage, os comandos do Rust e o evento são simulados: nenhum teste lê
// arquivo, grava no banco nem enfileira nada. Todo título, canal e id é inventado.
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  emit: vi.fn(),
  getBooks: vi.fn(),
  saveBook: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ emit: mocks.emit, listen: vi.fn() }))
vi.mock('../storage', () => ({ storage: { getBooks: mocks.getBooks, saveBook: mocks.saveBook } }))

import { DEFAULT_TRANSLATE_MODEL, TRANSLATE_MODEL_KEY } from './languageSettings'
import {
  addVideoToLibrary,
  audioCostText,
  audioCostTitle,
  audioMinutes,
  audioOffer,
  captionLanguageName,
  readyNotes,
  registerVideoBook,
  removeStudyItem,
  studyLineState,
  studyLineText,
  videoStudyRetry,
  type VideoStudyItem,
} from './videoStudy'

const ID = 'EXAMPLEID01'
const FILE_PATH = 'C:/data/books/item-1.video.json'

function item(patch: Partial<VideoStudyItem> = {}): VideoStudyItem {
  return {
    id: 'item-1',
    title: 'YouTube video',
    url: `https://www.youtube.com/watch?v=${ID}`,
    status: 'queued',
    stage: null,
    progressCurrent: 0,
    progressTotal: 0,
    error: null,
    createdAt: 1795800000000,
    request: { mode: 'captions', captionLang: null, startSec: 0 },
    video: null,
    outcome: null,
    languages: [],
    filePath: FILE_PATH,
    ...patch,
  }
}

function meta(language: string): VideoStudyItem['video'] {
  return {
    videoId: ID,
    title: 'Die alte Mühle',
    channel: 'Kanal Beispiel',
    durationSec: 540,
    language,
    embeddable: true,
    chapters: [],
  }
}

function timed(text: string): VideoWordTuple[] {
  return text.split(' ').map((word, i) => [word, i * 400, i * 400 + 360])
}

function videoFile(patch: Partial<VideoFile> = {}, source: Partial<VideoFile['source']> = {}): VideoFile {
  return {
    version: 1,
    videoId: ID,
    title: 'Le pain du matin, pas à pas',
    channel: 'Atelier Ardoise',
    durationSec: 161.6,
    language: 'fr',
    embeddable: true,
    dubbed: false,
    chapters: [],
    source: {
      kind: 'author',
      timing: 'block',
      punctuation: 'original',
      punctuationNote: null,
      captionLang: 'fr',
      model: null,
      fetchedAt: 1795800000000,
      ...source,
    },
    words: timed('Bonjour à tous, voici le pain du matin.'),
    ...patch,
  }
}

function videoBook(patch: Partial<Book> = {}): Book {
  return {
    id: 'book-1',
    format: 'video',
    title: 'Mit dem Rad zur Arbeit',
    author: 'Kanal Beispiel',
    filePath: 'C:/data/books/book-1.video.json',
    totalPages: 50,
    lastPage: 13,
    addedAt: 1,
    lastOpenedAt: null,
    zoom: 1,
    language: 'de',
    videoId: ID,
    resumeSec: 13,
    ...patch,
  } as Book
}

// O que cada comando do Rust devolve neste teste.
let listed: VideoStudyItem[]
let stored: VideoFile | string

function calls(command: string): unknown[] {
  return mocks.invoke.mock.calls.filter((call) => call[0] === command).map((call) => call[1])
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  listed = []
  stored = videoFile()
  mocks.getBooks.mockResolvedValue([])
  mocks.saveBook.mockResolvedValue(undefined)
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === 'video_study_list') return listed
    if (command === 'video_study_start') return 'item-new'
    if (command === 'books_read_file') {
      return new TextEncoder().encode(typeof stored === 'string' ? stored : JSON.stringify(stored)).buffer
    }
    return undefined
  })
})

describe('addVideoToLibrary', () => {
  it('enfileira o vídeo com o link na forma padrão, o tempo inicial e o modelo de tradução, e avisa a fila', async () => {
    await expect(addVideoToLibrary(` https://youtu.be/${ID}?t=1m30s `)).resolves.toEqual({
      ok: true,
      id: 'item-new',
      fromPlaylist: false,
    })
    expect(calls('video_study_start')).toEqual([
      {
        input: {
          url: `https://www.youtube.com/watch?v=${ID}`,
          startSec: 90,
          punctuationModel: DEFAULT_TRANSLATE_MODEL,
        },
      },
    ])
    expect(mocks.emit).toHaveBeenCalledWith('mincer://changed')
  })

  it('manda o modelo de tradução escolhido no Settings', async () => {
    localStorage.setItem(TRANSLATE_MODEL_KEY, 'example/other-model')
    await addVideoToLibrary(`https://youtu.be/${ID}`)
    expect(calls('video_study_start')).toEqual([
      { input: { url: `https://www.youtube.com/watch?v=${ID}`, startSec: 0, punctuationModel: 'example/other-model' } },
    ])
  })

  it('link de vídeo dentro de uma playlist: entra só o vídeo, e o resultado diz isso', async () => {
    await expect(
      addVideoToLibrary(`https://www.youtube.com/watch?v=${ID}&list=EXAMPLELIST1`),
    ).resolves.toEqual({ ok: true, id: 'item-new', fromPlaylist: true })
  })

  it('recusa link inválido, playlist e Shorts sem chamar o Rust', async () => {
    await expect(addVideoToLibrary('https://example.com/video/123')).resolves.toEqual({
      ok: false,
      message: "That doesn't look like a YouTube video link.",
    })
    await expect(addVideoToLibrary('https://www.youtube.com/playlist?list=EXAMPLELIST1')).resolves.toEqual({
      ok: false,
      message: "That's a playlist link. Paste the link of one video.",
    })
    await expect(addVideoToLibrary(`https://www.youtube.com/shorts/${ID}`)).resolves.toEqual({
      ok: false,
      message: "Shorts can't be added.",
    })
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.getBooks).not.toHaveBeenCalled()
  })

  it('vídeo que já está no Library: diz o título e devolve o livro para abrir', async () => {
    mocks.getBooks.mockResolvedValue([videoBook()])
    await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toEqual({
      ok: false,
      message: 'Already in your Library: Mit dem Rad zur Arbeit.',
      openBookId: 'book-1',
    })
    expect(calls('video_study_start')).toEqual([])
    expect(mocks.emit).not.toHaveBeenCalled()
  })

  it('um livro que não é vídeo não conta como repetido', async () => {
    mocks.getBooks.mockResolvedValue([{ ...videoBook(), format: 'pdf' }])
    await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toMatchObject({ ok: true })
  })

  it('vídeo já em preparo (o link do item em qualquer forma): não enfileira de novo', async () => {
    for (const status of ['queued', 'running'] as const) {
      listed = [item({ status, url: `https://youtu.be/${ID}` })]
      await expect(addVideoToLibrary(`https://www.youtube.com/watch?v=${ID}`)).resolves.toEqual({
        ok: false,
        message: 'This video is already being added.',
      })
    }
    expect(calls('video_study_start')).toEqual([])
    expect(calls('mincer_delete')).toEqual([])
  })

  it('a linha terminada do mesmo vídeo dá lugar ao item novo', async () => {
    const finished: Partial<VideoStudyItem>[] = [
      { status: 'done', outcome: 'live' },
      { status: 'done', outcome: 'no_captions' },
      { status: 'done', outcome: 'other_language', languages: ['en'] },
      { status: 'done', outcome: 'choose_language', languages: ['en-orig', 'fr-orig'] },
      { status: 'error', error: 'Could not read the video.' },
      { status: 'interrupted' },
    ]
    for (const patch of finished) {
      vi.clearAllMocks()
      listed = [item({ id: 'item-old', ...patch })]
      await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toEqual({
        ok: true,
        id: 'item-new',
        fromPlaylist: false,
      })
      // A linha antiga sai (com o arquivo, se havia) antes de o novo entrar.
      expect(calls('mincer_delete')).toEqual([{ id: 'item-old' }])
      const order = mocks.invoke.mock.calls.map((call) => call[0])
      expect(order.indexOf('mincer_delete')).toBeLessThan(order.indexOf('video_study_start'))
    }
  })

  it('a linha do modo áudio e a pronta à espera do registro ficam: o link aponta para elas', async () => {
    const kept: Partial<VideoStudyItem>[] = [
      { status: 'error', request: { mode: 'audio', captionLang: null, startSec: 0 } },
      { status: 'interrupted', request: { mode: 'audio', captionLang: null, startSec: 0 } },
      { status: 'done', outcome: 'ready' },
    ]
    for (const patch of kept) {
      listed = [item(patch)]
      await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toEqual({
        ok: false,
        message: 'This video is already in the Library list. Choose what to do on its row.',
      })
    }
    expect(calls('video_study_start')).toEqual([])
    expect(calls('mincer_delete')).toEqual([])
  })

  it('um item de outro vídeo, ou um item cancelado do mesmo vídeo, não impede', async () => {
    listed = [item({ url: 'https://www.youtube.com/watch?v=EXAMPLEID02' }), item({ id: 'item-2', status: 'cancelled' })]
    await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toMatchObject({ ok: true })
  })

  it('o erro do comando vai como veio', async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === 'video_study_start') throw 'This is not a valid YouTube link.'
      return []
    })
    await expect(addVideoToLibrary(`https://youtu.be/${ID}`)).resolves.toEqual({
      ok: false,
      message: 'This is not a valid YouTube link.',
    })
    expect(mocks.emit).not.toHaveBeenCalled()
  })
})

describe('registerVideoBook', () => {
  it('lê o arquivo, grava o livro com o id do item, tira o item da fila e avisa', async () => {
    const ready = item({ status: 'done', outcome: 'ready', request: { mode: 'captions', captionLang: null, startSec: 90 } })
    const { book, file } = (await registerVideoBook(ready))!
    expect(calls('books_read_file')).toEqual([{ path: FILE_PATH }])
    expect(book).toEqual({
      id: 'item-1',
      format: 'video',
      title: 'Le pain du matin, pas à pas',
      author: 'Atelier Ardoise',
      filePath: FILE_PATH,
      totalPages: 162,
      lastPage: 90,
      addedAt: 1795800000000,
      lastOpenedAt: null,
      zoom: 1,
      language: 'fr',
      videoId: ID,
      resumeSec: 90,
    })
    expect(file.videoId).toBe(ID)
    expect(mocks.saveBook).toHaveBeenCalledWith(book)
    expect(calls('mincer_delete')).toEqual([{ id: 'item-1' }])
    expect(mocks.emit).toHaveBeenCalledWith('mincer://changed')
  })

  it('sem título, canal nem tempo inicial: o título do item, autor vazio e a posição mínima', async () => {
    stored = videoFile({ title: '', channel: '', durationSec: 0.2 })
    const { book } = (await registerVideoBook(item({ title: 'YouTube video' })))!
    expect(book).toMatchObject({ title: 'YouTube video', author: null, totalPages: 1, lastPage: 1, resumeSec: 0 })
  })

  it('tempo inicial do link depois do fim do vídeo: a posição fica no fim', async () => {
    const late = item({ request: { mode: 'captions', captionLang: null, startSec: 99999 } })
    expect((await registerVideoBook(late))!.book).toMatchObject({ resumeSec: 161.6, lastPage: 162 })
  })

  it('arquivo sem língua: detecta pelo texto; texto curto demais fica sem língua', async () => {
    const prose =
      'the baker gets up before the sun and he is in the kitchen with the flour and the water that he needs for the bread of the day and it is not a job that you do in a hurry because the dough has to rest and the oven has to be hot when it is time'
    stored = videoFile({ language: '', words: timed(prose) })
    expect((await registerVideoBook(item()))!.book.language).toBe('en')

    stored = videoFile({ language: '', words: timed('Bonjour à tous.') })
    expect((await registerVideoBook(item()))!.book.language).toBe('')
  })

  it('arquivo inválido: lança, e não grava o livro nem tira o item da fila', async () => {
    stored = '{"version":2}'
    await expect(registerVideoBook(item())).rejects.toThrow('This transcript file is not valid.')
    expect(mocks.saveBook).not.toHaveBeenCalled()
    expect(calls('mincer_delete')).toEqual([])
  })

  it('o livro que não grava deixa o item na fila', async () => {
    mocks.saveBook.mockRejectedValue(new Error('database is locked'))
    await expect(registerVideoBook(item())).rejects.toThrow('database is locked')
    expect(calls('mincer_delete')).toEqual([])
  })

  it('já existe um livro com o id do item: não regrava o livro, só tira o item da fila', async () => {
    // O item sobrou na fila (a remoção falhou da outra vez); o vídeo já foi
    // aberto e tem posição guardada.
    mocks.getBooks.mockResolvedValue([videoBook({ id: 'item-1', lastOpenedAt: 1795800500000 })])
    await expect(registerVideoBook(item({ status: 'done', outcome: 'ready' }))).resolves.toBeNull()
    expect(mocks.saveBook).not.toHaveBeenCalled()
    expect(calls('books_read_file')).toEqual([])
    expect(calls('mincer_delete')).toEqual([{ id: 'item-1' }])
    expect(mocks.emit).toHaveBeenCalledWith('mincer://changed')
  })

  it('repetir o registro é inofensivo: a segunda vez encontra o livro e não o regrava', async () => {
    const ready = item({ status: 'done', outcome: 'ready' })
    const first = await registerVideoBook(ready)
    expect(mocks.saveBook).toHaveBeenCalledTimes(1)

    mocks.getBooks.mockResolvedValue([{ ...first!.book, resumeSec: 95, lastPage: 95, lastOpenedAt: 1795800500000 }])
    await expect(registerVideoBook(ready)).resolves.toBeNull()
    expect(mocks.saveBook).toHaveBeenCalledTimes(1)
    expect(calls('mincer_delete')).toEqual([{ id: 'item-1' }, { id: 'item-1' }])
  })

  it('um livro com outro id não conta: o item é registrado', async () => {
    mocks.getBooks.mockResolvedValue([videoBook({ id: 'book-1' })])
    const registered = await registerVideoBook(item({ status: 'done', outcome: 'ready' }))
    expect(registered?.book.id).toBe('item-1')
    expect(mocks.saveBook).toHaveBeenCalledTimes(1)
  })

  it('livro que já existe e remoção que falha de novo: o erro sobe, e o livro continua intocado', async () => {
    mocks.getBooks.mockResolvedValue([videoBook({ id: 'item-1' })])
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === 'mincer_delete') throw 'Could not delete the item files.'
      return undefined
    })
    await expect(registerVideoBook(item({ status: 'done', outcome: 'ready' }))).rejects.toBe(
      'Could not delete the item files.',
    )
    expect(mocks.saveBook).not.toHaveBeenCalled()
    expect(mocks.emit).not.toHaveBeenCalled()
  })
})

describe('removeStudyItem', () => {
  it('apaga o arquivo da transcrição e o item, e avisa a fila', async () => {
    await removeStudyItem(item())
    expect(calls('books_delete_file')).toEqual([{ path: FILE_PATH }])
    expect(calls('mincer_delete')).toEqual([{ id: 'item-1' }])
    expect(mocks.emit).toHaveBeenCalledWith('mincer://changed')
  })
})

describe('videoStudyRetry', () => {
  it('manda o id e o pedido como o comando espera', async () => {
    const request = { mode: 'captions' as const, captionLang: 'en', punctuationModel: 'example/model', transcriptionModel: null }
    await videoStudyRetry('item-1', request)
    expect(calls('video_study_retry')).toEqual([{ id: 'item-1', request }])
  })

  it('no modo áudio, leva o modelo de transcrição', async () => {
    const request = {
      mode: 'audio' as const,
      captionLang: null,
      punctuationModel: null,
      transcriptionModel: 'example/speech-to-text',
    }
    await videoStudyRetry('item-1', request)
    expect(calls('video_study_retry')).toEqual([{ id: 'item-1', request }])
  })
})

describe('readyNotes', () => {
  it('vídeo comum não tem recado', () => {
    expect(readyNotes(videoFile())).toEqual([])
  })

  it('diz o que muda no uso: sem player, sem pontuação, pontuação descartada, mais de uma faixa de áudio', () => {
    expect(readyNotes(videoFile({ embeddable: false }))).toEqual([
      "Transcript only: its owner doesn't allow playing it in other apps.",
    ])
    expect(readyNotes(videoFile({}, { kind: 'auto', punctuation: 'none' }))).toEqual([
      'Automatic captions without punctuation.',
    ])
    expect(readyNotes(videoFile({}, { kind: 'auto', punctuation: 'failed' }))).toEqual([
      'The punctuation added by AI was discarded.',
    ])
    expect(readyNotes(videoFile({ dubbed: true, embeddable: false }))).toEqual([
      "Transcript only: its owner doesn't allow playing it in other apps.",
      'This video has more than one audio track.',
    ])
  })
})

describe('studyLineState e studyLineText', () => {
  it('na fila', () => {
    expect(studyLineState(item(), false)).toBe('queued')
    expect(studyLineText(item(), null)).toBe('Waiting in the Mincer queue…')
  })

  it('cada etapa do preparo, pelo evento do job ou, sem ele, pela etapa da lista', () => {
    const running = item({ status: 'running', stage: 'video_info' })
    const at = (stage: string) => ({ itemId: 'item-1', stage, current: 0, total: 0 })
    expect(studyLineState(running, false)).toBe('running')
    expect(studyLineText(running, null)).toBe('Getting video details…')
    expect(studyLineText(running, at('captions'))).toBe('Getting captions…')
    expect(studyLineText(running, at('punctuating'))).toBe('Adding punctuation…')
    expect(studyLineText(item({ status: 'running' }), null)).toBe('Preparing…')
    expect(studyLineText(running, at('another_stage'))).toBe('Preparing…')
  })

  it('pronto: terminando o registro, ou o registro falhou', () => {
    const ready = item({ status: 'done', outcome: 'ready' })
    expect(studyLineState(ready, false)).toBe('finishing')
    expect(studyLineText(ready, null)).toBe('Finishing…')
    expect(studyLineState(ready, true)).toBe('register_error')
    expect(studyLineText(ready, null, true)).toBe("Couldn't read the transcript file.")
  })

  it('sem legenda', () => {
    const none = item({ status: 'done', outcome: 'no_captions' })
    expect(studyLineState(none, false)).toBe('no_captions')
    expect(studyLineText(none, null)).toBe('No captions for this video.')
  })

  it('legenda só em outra língua: diz quais, e a língua do vídeo quando se sabe', () => {
    const other = (languages: string[], language: string) =>
      item({ status: 'done', outcome: 'other_language', languages, video: meta(language) })
    expect(studyLineState(other(['en'], 'de'), false)).toBe('other_language')
    expect(studyLineText(other(['en'], 'de'), null)).toBe('Captions only in English. The video is in German.')
    expect(studyLineText(other(['en', 'es'], ''), null)).toBe('Captions only in English and Spanish.')
    expect(studyLineText(other(['en', 'es', 'it'], 'de'), null)).toBe(
      'Captions only in English, Spanish and Italian. The video is in German.',
    )
    expect(studyLineText(other(['en', 'es', 'it', 'nl', 'pt'], ''), null)).toBe(
      'Captions only in English, Spanish, Italian and 2 more.',
    )
  })

  it('mais de uma língua de áudio', () => {
    const choose = item({ status: 'done', outcome: 'choose_language', languages: ['fr-orig', 'en-orig'] })
    expect(studyLineState(choose, false)).toBe('choose_language')
    expect(studyLineText(choose, null)).toBe(
      'This video has audio in more than one language. Choose the one you want to study.',
    )
  })

  it('ao vivo', () => {
    const live = item({ status: 'done', outcome: 'live' })
    expect(studyLineState(live, false)).toBe('live')
    expect(studyLineText(live, null)).toBe(
      "Live streams can't be added. Try again when the stream has ended and been saved.",
    )
  })

  it('erro: só a frase, sem o detalhe técnico', () => {
    const failed = item({ status: 'error', error: 'Could not read the video\n\nERROR: example detail' })
    expect(studyLineState(failed, false)).toBe('error')
    expect(studyLineText(failed, null)).toBe('Could not read the video')
    expect(studyLineText(item({ status: 'error' }), null)).toBe("This video couldn't be added.")
  })

  it('interrompido', () => {
    const interrupted = item({ status: 'interrupted' })
    expect(studyLineState(interrupted, false)).toBe('interrupted')
    expect(studyLineText(interrupted, null)).toBe('Monet was closed while this video was being prepared.')
  })
})

describe('áudio: preparo na linha', () => {
  const at = (stage: string, current: number, total: number) => ({ itemId: 'item-1', stage, current, total })
  const running = item({ status: 'running', request: { mode: 'audio', captionLang: null, startSec: 0 } })

  it('download em %, preparo do áudio e o pedaço em transcrição', () => {
    expect(studyLineText(running, at('downloading', 0, 100))).toBe('Downloading the audio · 0%')
    expect(studyLineText(running, at('downloading', 42, 100))).toBe('Downloading the audio · 42%')
    expect(studyLineText(running, at('extracting', 0, 0))).toBe('Preparing the audio…')
    expect(studyLineText(running, at('splitting', 0, 0))).toBe('Preparing the audio…')
    // `current` conta os pedaços prontos: o que está em curso é o seguinte.
    expect(studyLineText(running, at('transcribing', 1, 5))).toBe('Transcribing the audio · 2 of 5')
    expect(studyLineText(running, at('transcribing', 5, 5))).toBe('Transcribing the audio · 5 of 5')
  })

  it('sem evento, lê a etapa e o avanço da lista', () => {
    const listedItem = { ...running, stage: 'transcribing', progressCurrent: 0, progressTotal: 3 }
    expect(studyLineText(listedItem, null)).toBe('Transcribing the audio · 1 of 3')
  })
})

describe('áudio: oferta na linha sem legenda', () => {
  const noCaptions = (durationSec: number | null) =>
    item({
      status: 'done',
      outcome: 'no_captions',
      video: durationSec === null ? null : { ...meta('fr')!, durationSec },
    })
  const setup = (patch: Partial<{ hasKey: boolean; model: string | null; pricePerSecond: number | null }> = {}) => ({
    hasKey: true,
    model: 'example/speech-to-text',
    pricePerSecond: 0.0001,
    ...patch,
  })

  it('espera estimada: um minuto a cada quatro de vídeo, no mínimo dois', () => {
    expect(audioMinutes(0)).toBe(2)
    expect(audioMinutes(300)).toBe(2)
    expect(audioMinutes(720)).toBe(3)
    expect(audioMinutes(3600)).toBe(15)
  })

  it('custo com duas casas, ou "less than $0.01"; sem preço ou sem duração, desconhecido', () => {
    expect(audioCostText(0.0001, 1200)).toBe('about $0.12')
    expect(audioCostText(0.0001, 50)).toBe('less than $0.01')
    expect(audioCostText(0.0001, 100)).toBe('about $0.01')
    expect(audioCostText(null, 1200)).toBeNull()
    expect(audioCostText(0.0001, 0)).toBeNull()
  })

  it('a dica do botão diz o custo, ou de onde ele depende', () => {
    expect(audioCostTitle('about $0.12')).toBe(
      'Costs about $0.12 with the transcription model chosen in Settings › Mincer.',
    )
    expect(audioCostTitle(null)).toBe('The cost depends on the transcription model (Settings › Mincer).')
  })

  it('a chave vem antes do modelo', () => {
    expect(audioOffer(noCaptions(1200), setup({ hasKey: false, model: null }))).toEqual({ kind: 'no_key' })
    expect(audioOffer(noCaptions(1200), setup({ model: null }))).toEqual({ kind: 'no_model' })
    expect(audioOffer(noCaptions(1200), setup())).toEqual({ kind: 'ready', minutes: 5, cost: 'about $0.12' })
    expect(audioOffer(noCaptions(null), setup())).toEqual({ kind: 'ready', minutes: 2, cost: null })
  })

  it('o texto da linha em cada caso', () => {
    const text = (durationSec: number | null, patch: Parameters<typeof setup>[0] = {}) => {
      const row = noCaptions(durationSec)
      return studyLineText(row, null, false, audioOffer(row, setup(patch)))
    }
    expect(text(1200)).toBe('No captions for this video. Monet can transcribe the audio: about 5 min, about $0.12.')
    expect(text(50)).toBe('No captions for this video. Monet can transcribe the audio: about 2 min, less than $0.01.')
    expect(text(1200, { pricePerSecond: null })).toBe(
      'No captions for this video. Monet can transcribe the audio: about 5 min.',
    )
    expect(text(1200, { model: null })).toBe(
      'No captions for this video. To transcribe the audio, choose a transcription model in Settings › Mincer.',
    )
    expect(text(1200, { hasKey: false })).toBe(
      'No captions for this video. To transcribe the audio, add your OpenRouter key in Settings.',
    )
  })

  it('a oferta só muda a linha sem legenda', () => {
    const other = item({ status: 'done', outcome: 'other_language', languages: ['en'], video: meta('de') })
    expect(studyLineText(other, null, false, audioOffer(other, setup()))).toBe(
      'Captions only in English. The video is in German.',
    )
  })
})

describe('captionLanguageName', () => {
  it('dá o nome da língua da faixa, com ou sem a marca de faixa original', () => {
    expect(captionLanguageName('fr-orig')).toBe('French')
    expect(captionLanguageName('en')).toBe('English')
  })
})
