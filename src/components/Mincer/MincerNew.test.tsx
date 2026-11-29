import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MincerJobState } from '../../hooks/useMincerJob'

// A aba YouTube da tela New. A entrada no Library (`addVideoToLibrary`) e o Rust
// são simulados. Todo link e id é inventado.
const mocks = vi.hoisted(() => ({
  addVideoToLibrary: vi.fn(),
  invoke: vi.fn(async () => null),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }),
}))
vi.mock('../../lib/videoStudy', () => ({ addVideoToLibrary: mocks.addVideoToLibrary }))
vi.mock('./SummaryOptions', () => ({ SummaryOptions: () => <div data-testid="summary-options" /> }))

import { MincerNew } from './MincerNew'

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

let host: HTMLDivElement
let root: Root
const onStarted = vi.fn()
const onOpenLibrary = vi.fn()
const onOpenBook = vi.fn()

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

function render() {
  act(() =>
    root.render(
      <MincerNew
        job={job}
        confirm={vi.fn()}
        showIntro={false}
        missingApiKey
        onStarted={onStarted}
        onQueued={() => {}}
        onOpenSettings={() => {}}
        onOpenLibrary={onOpenLibrary}
        onOpenBook={onOpenBook}
      />,
    ),
  )
}

function button(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((b) => b.textContent === label)
}

function click(label: string) {
  const el = button(label)
  expect(el, label).toBeDefined()
  act(() => el!.click())
}

function typeLink(value: string) {
  const input = host.querySelector('input') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// Aba YouTube, no modo pedido do controle segmentado, com o campo vazio (o
// rascunho é do módulo e passa de um teste ao outro).
function openYoutube(study: boolean) {
  render()
  click('YouTube')
  click(study ? 'Study in Library' : 'Summarize')
  typeLink('')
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

describe('MincerNew › YouTube › Study in Library', () => {
  it('sem resumo, sem linha de modelos e sem bloqueio por chave ou modelo', () => {
    openYoutube(true)
    expect(host.querySelector('[data-testid="summary-options"]')).toBeNull()
    expect(host.textContent).not.toContain('Transcription:')
    expect(host.textContent).not.toContain('Add your OpenRouter key in Settings.')
    expect(host.textContent).toContain(
      'Adds the video to the Library with its transcript, synced to the video. Nothing is summarized.',
    )
    expect(button('Add to Library')?.disabled).toBe(true)
    typeLink(LINK)
    expect(button('Add to Library')?.disabled).toBe(false)
  })

  it('Summarize continua pedindo a chave e o modelo, com o resumo', () => {
    openYoutube(false)
    expect(host.querySelector('[data-testid="summary-options"]')).not.toBeNull()
    expect(host.textContent).toContain('Transcription:')
    expect(host.textContent).toContain('Add your OpenRouter key in Settings.')
    expect(button('Transcribe & summarize')).toBeDefined()
    expect(button('Add to Library')).toBeUndefined()
  })

  it('Add to Library: limpa o campo, avisa e oferece o Library; nada é selecionado no histórico', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({ ok: true, id: 'item-1', fromPlaylist: false })
    openYoutube(true)
    typeLink(LINK)
    click('Add to Library')
    await flush()

    expect(mocks.addVideoToLibrary).toHaveBeenCalledWith(LINK)
    expect((host.querySelector('input') as HTMLInputElement).value).toBe('')
    expect(host.textContent).toContain('Added to the Library. It will be ready there in a moment.')
    expect(onStarted).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalledWith('mincer_start', expect.anything())

    click('Open Library')
    expect(onOpenLibrary).toHaveBeenCalledTimes(1)
  })

  it('link de vídeo numa playlist: diz que só o vídeo entrou', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({ ok: true, id: 'item-1', fromPlaylist: true })
    openYoutube(true)
    typeLink(`${LINK}&list=EXAMPLELIST1`)
    click('Add to Library')
    await flush()
    expect(host.textContent).toContain('Only this video was added, not the playlist.')
  })

  it('vídeo que já está no Library: a mensagem com "Open", e o campo fica', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({
      ok: false,
      message: 'Already in your Library: A walk through the old market.',
      openBookId: 'book-1',
    })
    openYoutube(true)
    typeLink(LINK)
    click('Add to Library')
    await flush()

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Already in your Library: A walk through the old market.',
    )
    expect((host.querySelector('input') as HTMLInputElement).value).toBe(LINK)
    click('Open')
    expect(onOpenBook).toHaveBeenCalledWith('book-1')
  })

  it('falha sem livro para abrir: só a mensagem', async () => {
    mocks.addVideoToLibrary.mockResolvedValue({ ok: false, message: "Shorts can't be added." })
    openYoutube(true)
    typeLink('https://www.youtube.com/shorts/EXAMPLEID01')
    click('Add to Library')
    await flush()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Shorts can't be added.")
    expect(button('Open')).toBeUndefined()
  })

  it('a escolha fica no rascunho ao remontar a tela', () => {
    openYoutube(true)
    act(() => root.unmount())
    root = createRoot(host)
    render()
    expect(button('Study in Library')?.getAttribute('aria-checked')).toBe('true')
    expect(button('Add to Library')).toBeDefined()
  })
})
