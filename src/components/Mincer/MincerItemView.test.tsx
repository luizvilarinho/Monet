import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MincerJobState } from '../../hooks/useMincerJob'
import type { MincerItem } from '../../lib/mincer'

// O "Study in Library" de um item de YouTube pronto. O Rust, a entrada no
// Library e as saídas pesadas (chat, nota, Markdown) são simulados. Todo
// título, link e texto é inventado.
const mocks = vi.hoisted(() => ({
  item: null as unknown,
  addVideoToLibrary: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string) => (command === 'mincer_get' ? mocks.item : null)),
}))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }))
vi.mock('../../hooks/useMincerJob', () => ({ useMincerProgress: () => null }))
vi.mock('../../hooks/useChat', () => ({
  createMincerChatConversation: vi.fn(),
  deleteMincerChatFolder: vi.fn(),
  getMincerChatFolderId: () => null,
}))
vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }))
vi.mock('../../lib/videoStudy', () => ({ addVideoToLibrary: mocks.addVideoToLibrary }))
vi.mock('../ChatPanel/SaveToNoteModal', () => ({ SaveToNoteModal: () => null }))
vi.mock('./SummaryOptions', () => ({ SummaryOptions: () => null }))

import { MincerItemView } from './MincerItemView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const LINK = 'https://www.youtube.com/watch?v=EXAMPLEID01'

const job: MincerJobState = {
  activeItemId: null,
  recording: false,
  recordingStartedAt: null,
  unseenCount: 0,
  attentionCount: 0,
  refreshUnseen: () => {},
  revision: 0,
}

function youtubeItem(patch: Partial<MincerItem> = {}): MincerItem {
  return {
    id: 'item-1',
    kind: 'youtube',
    title: 'A walk through the old market',
    source: LINK,
    status: 'done',
    stage: null,
    progressCurrent: 0,
    progressTotal: 0,
    error: null,
    preset: null,
    summaryPrompt: null,
    transcriptionModel: 'example/transcriber',
    summaryModel: 'example/writer',
    transcript: 'The stalls open early and the bread is still warm.',
    summary: 'A short walk past the stalls.',
    createdAt: 1795800000000,
    updatedAt: 1795800000000,
    unseen: false,
    sentToNotebookAt: null,
    ...patch,
  }
}

let host: HTMLDivElement
let root: Root
const onOpenLibrary = vi.fn()
const onOpenBook = vi.fn()

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

async function render(item: MincerItem) {
  mocks.item = item
  act(() =>
    root.render(
      <MincerItemView
        itemId={item.id}
        job={job}
        confirm={vi.fn()}
        queuePosition={null}
        onDeleted={() => {}}
        onChanged={() => {}}
        notebooks={[]}
        notes={[]}
        onCreateNotebook={vi.fn()}
        onCreateNote={vi.fn()}
        onSaveNote={vi.fn()}
        onNavigateToNote={() => {}}
        onOpenChat={() => {}}
        onOpenLibrary={onOpenLibrary}
        onOpenBook={onOpenBook}
      />,
    ),
  )
  await flush()
}

function button(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((b) => b.textContent === label)
}

async function click(label: string) {
  const el = button(label)
  expect(el, label).toBeDefined()
  act(() => el!.click())
  await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('MincerItemView › Study in Library', () => {
  it('item de YouTube pronto: o botão manda o mesmo link ao Library e oferece abri-lo', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({ ok: true, id: 'item-2', fromPlaylist: false })
    await render(youtubeItem())
    expect(button('Study in Library')?.title).toBe(
      'Adds this video to the Library with a transcript synced to the video',
    )

    await click('Study in Library')
    expect(mocks.addVideoToLibrary).toHaveBeenCalledWith(LINK)
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Added to the Library. It will be ready there in a moment.',
    )
    await click('Open Library')
    expect(onOpenLibrary).toHaveBeenCalledTimes(1)
  })

  it('vídeo que já está no Library: a mensagem com "Open"', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({
      ok: false,
      message: 'Already in your Library: A walk through the old market.',
      openBookId: 'book-1',
    })
    await render(youtubeItem())
    await click('Study in Library')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Already in your Library: A walk through the old market.',
    )
    await click('Open')
    expect(onOpenBook).toHaveBeenCalledWith('book-1')
  })

  it('não aparece em item que não é de YouTube, nem em YouTube que não terminou', async () => {
    await render(youtubeItem({ kind: 'file', source: 'C:/media/example-talk.mp3' }))
    expect(button('Send to notebook')).toBeDefined()
    expect(button('Study in Library')).toBeUndefined()

    act(() => root.unmount())
    root = createRoot(host)
    await render(youtubeItem({ status: 'error', error: 'Could not download the audio.' }))
    expect(button('Send to notebook')).toBeDefined()
    expect(button('Study in Library')).toBeUndefined()
  })
})
