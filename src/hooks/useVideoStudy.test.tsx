import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoBook } from '../types'
import type { VideoStudyItem } from '../lib/videoStudy'
import type { VideoFile } from '../lib/videoTranscript'

// A fila, o registro e a remoção são simulados: o que se testa é o que o hook
// decide fazer com cada item da lista. Todo título e id é inventado.
const mocks = vi.hoisted(() => ({
  videoStudyList: vi.fn(),
  registerVideoBook: vi.fn(),
  removeStudyItem: vi.fn(),
}))

vi.mock('../storage', () => ({ storage: {} }))
vi.mock('../lib/videoStudy', async (importActual) => ({
  ...(await importActual<typeof import('../lib/videoStudy')>()),
  videoStudyList: mocks.videoStudyList,
  registerVideoBook: mocks.registerVideoBook,
  removeStudyItem: mocks.removeStudyItem,
}))

import { useVideoStudy, type VideoStudyState } from './useVideoStudy'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function item(id: string, patch: Partial<VideoStudyItem> = {}): VideoStudyItem {
  return {
    id,
    title: 'Le pain du matin, pas à pas',
    url: 'https://www.youtube.com/watch?v=EXAMPLEID01',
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
    filePath: `C:/data/books/${id}.video.json`,
    ...patch,
  }
}

function ready(id: string): VideoStudyItem {
  return item(id, { status: 'done', outcome: 'ready' })
}

function registered(id: string, file: Partial<VideoFile> = {}) {
  return {
    book: { id, title: 'Le pain du matin, pas à pas', language: 'fr' } as VideoBook,
    file: { embeddable: true, dubbed: false, source: { punctuation: 'original' }, ...file } as VideoFile,
  }
}

let host: HTMLDivElement
let root: Root
let latest: VideoStudyState
const onReady = vi.fn<(book: VideoBook, file: VideoFile) => void>()

function Probe({ revision }: { revision: number }) {
  const state = useVideoStudy(revision, onReady)
  useEffect(() => {
    latest = state
  })
  return null
}

// Monta (ou atualiza) com a revisão dada e espera as respostas pendentes.
async function render(revision: number) {
  act(() => root.render(<Probe revision={revision} />))
  await flush()
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.videoStudyList.mockResolvedValue([])
  mocks.removeStudyItem.mockResolvedValue(undefined)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('useVideoStudy', () => {
  it('mostra os itens da fila e relê a lista a cada revisão', async () => {
    mocks.videoStudyList.mockResolvedValue([item('a1')])
    await render(0)
    expect(latest.items.map((i) => i.id)).toEqual(['a1'])
    expect(latest.lastReady).toBeNull()

    mocks.videoStudyList.mockResolvedValue([item('a1', { status: 'running' }), item('a2')])
    await render(1)
    expect(latest.items.map((i) => i.status)).toEqual(['running', 'queued'])
    expect(mocks.videoStudyList).toHaveBeenCalledTimes(2)
    expect(mocks.registerVideoBook).not.toHaveBeenCalled()
  })

  it('item pronto vira livro uma vez só, mesmo com outra leitura da lista no meio, e avisa', async () => {
    let finish!: (value: ReturnType<typeof registered>) => void
    mocks.registerVideoBook.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    mocks.videoStudyList.mockResolvedValue([ready('b1')])
    await render(0)
    // O registro ainda não terminou: a linha continua lá ("Finishing…").
    expect(latest.items.map((i) => i.id)).toEqual(['b1'])
    await render(1)
    expect(mocks.registerVideoBook).toHaveBeenCalledTimes(1)
    expect(mocks.registerVideoBook).toHaveBeenCalledWith(ready('b1'))

    const result = registered('b1', { dubbed: true })
    finish(result)
    await flush()
    expect(latest.items).toEqual([])
    expect(latest.booksRevision).toBe(1)
    expect(latest.lastReady).toEqual({
      seq: 1,
      bookId: 'b1',
      title: 'Le pain du matin, pas à pas',
      language: 'fr',
      notes: ['This video has more than one audio track.'],
    })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady).toHaveBeenCalledWith(result.book, result.file)

    // A lista ainda traz o item (a fila não o soltou): não registra de novo.
    await render(2)
    expect(mocks.registerVideoBook).toHaveBeenCalledTimes(1)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('item pronto cujo livro já existia (sobrou na fila): a linha some, sem aviso nem releitura dos livros', async () => {
    mocks.registerVideoBook.mockResolvedValue(null)
    mocks.videoStudyList.mockResolvedValue([ready('g1'), item('g2')])
    await render(0)
    expect(mocks.registerVideoBook).toHaveBeenCalledTimes(1)
    expect(latest.items.map((i) => i.id)).toEqual(['g2'])
    expect(latest.booksRevision).toBe(0)
    expect(latest.lastReady).toBeNull()
    expect(latest.registerErrors).toEqual({})
    expect(onReady).not.toHaveBeenCalled()
  })

  it('item cancelado sai da fila e não aparece', async () => {
    mocks.videoStudyList.mockResolvedValue([item('c1', { status: 'cancelled' }), item('c2')])
    await render(0)
    await render(1)
    expect(latest.items.map((i) => i.id)).toEqual(['c2'])
    expect(mocks.removeStudyItem).toHaveBeenCalledTimes(1)
    expect(mocks.removeStudyItem).toHaveBeenCalledWith(item('c1', { status: 'cancelled' }))
  })

  it('a remoção que falha é tentada de novo na leitura seguinte', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.removeStudyItem.mockRejectedValueOnce('Could not delete the item files.')
    mocks.videoStudyList.mockResolvedValue([item('d1', { status: 'cancelled' })])
    await render(0)
    await render(1)
    expect(mocks.removeStudyItem).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })

  it('registro que falha: guarda a mensagem e só tenta de novo depois que o item volta à fila', async () => {
    mocks.registerVideoBook.mockRejectedValue(new Error('This transcript file is not valid.'))
    mocks.videoStudyList.mockResolvedValue([ready('e1')])
    await render(0)
    expect(latest.registerErrors).toEqual({ e1: 'This transcript file is not valid.' })
    expect(latest.items.map((i) => i.id)).toEqual(['e1'])
    expect(latest.booksRevision).toBe(0)
    expect(onReady).not.toHaveBeenCalled()

    await render(1)
    expect(mocks.registerVideoBook).toHaveBeenCalledTimes(1)

    // "Try again": o item volta à fila e o erro some.
    mocks.videoStudyList.mockResolvedValue([item('e1')])
    await render(2)
    expect(latest.registerErrors).toEqual({})

    mocks.registerVideoBook.mockResolvedValue(registered('e1'))
    mocks.videoStudyList.mockResolvedValue([ready('e1')])
    await render(3)
    expect(mocks.registerVideoBook).toHaveBeenCalledTimes(2)
    expect(latest.booksRevision).toBe(1)
    expect(latest.lastReady).toMatchObject({ bookId: 'e1', notes: [] })
  })

  it('a resposta de uma leitura antiga, chegando depois, é ignorada', async () => {
    let finishOld!: (list: VideoStudyItem[]) => void
    mocks.videoStudyList.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
    await render(0)
    mocks.videoStudyList.mockResolvedValue([item('f2')])
    await render(1)
    expect(latest.items.map((i) => i.id)).toEqual(['f2'])

    finishOld([ready('f1')])
    await flush()
    expect(latest.items.map((i) => i.id)).toEqual(['f2'])
    expect(mocks.registerVideoBook).not.toHaveBeenCalled()
  })
})
