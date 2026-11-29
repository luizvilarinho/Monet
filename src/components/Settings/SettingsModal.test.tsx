import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// O Rust é simulado por um roteador de comandos: o que se testa é o bloco do
// yt-dlp em Settings › Mincer. Nenhum download acontece; as versões são inventadas.
const rt = vi.hoisted(() => ({
  handlers: {} as Record<string, (args?: unknown) => unknown>,
  calls: [] as string[],
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: unknown) => {
    rt.calls.push(command)
    const handler = rt.handlers[command]
    return handler ? handler(args) : false
  }),
}))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '0.0.0') }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn() }))
vi.mock('./LanguageSettings', () => ({ LanguageSettings: () => null }))

import { SettingsModal } from './SettingsModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

async function render() {
  act(() =>
    root.render(
      <SettingsModal
        open
        initialSection="mincer"
        onClose={() => {}}
        onApiKeyChanged={() => {}}
        onUpdateFound={() => {}}
        onOpenLanguageProfile={async () => ({ ok: true }) as never}
      />,
    ),
  )
  await flush()
}

function button(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((b) => b.textContent === label)
}

function versionLine(): string {
  const label = [...host.querySelectorAll('span')].find((s) => s.textContent === 'Version')
  return label?.nextElementSibling?.textContent ?? ''
}

async function click(el: HTMLElement | undefined) {
  expect(el).toBeDefined()
  act(() => el!.click())
  await flush()
}

beforeEach(() => {
  rt.calls = []
  rt.handlers = {
    ytdlp_status: () => ({ version: '2026.03.17', updated: false }),
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('Settings › Mincer › yt-dlp', () => {
  it('ao abrir a seção lê a versão em uso, sem baixar nada', async () => {
    await render()
    expect(host.textContent).toContain('YouTube downloader (yt-dlp)')
    expect(versionLine()).toBe('2026.03.17 · bundled with Monet')
    expect(button('Update yt-dlp')).toBeDefined()
    expect(button('Use the bundled version')).toBeUndefined()
    expect(host.textContent).toContain('Monet downloads yt-dlp from its official GitHub releases')
    expect(rt.calls).toContain('ytdlp_status')
    expect(rt.calls).not.toContain('ytdlp_update')
  })

  it('Update: "Downloading…" desligado durante o download, depois a versão nova e a volta à do instalador', async () => {
    let finish: (value: unknown) => void = () => {}
    rt.handlers.ytdlp_update = () => new Promise((resolve) => (finish = resolve))
    await render()

    await click(button('Update yt-dlp'))
    expect(button('Downloading…')?.disabled).toBe(true)

    await act(async () => finish({ version: '2026.11.23', updated: true }))
    await flush()
    expect(versionLine()).toBe('2026.11.23 · updated')
    expect(host.textContent).toContain('Updated to version 2026.11.23.')
    expect(button('Update yt-dlp')?.disabled).toBe(false)
    expect(button('Use the bundled version')).toBeDefined()
  })

  it('falha no Update: a frase do erro embaixo, e a versão em uso fica como estava', async () => {
    rt.handlers.ytdlp_update = () => Promise.reject('Wait for the current Mincer item to finish, then update.')
    await render()

    await click(button('Update yt-dlp'))
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Wait for the current Mincer item to finish, then update.',
    )
    expect(versionLine()).toBe('2026.03.17 · bundled with Monet')
    expect(button('Update yt-dlp')?.disabled).toBe(false)
  })

  it('Use the bundled version: apaga a cópia atualizada e mostra a versão do instalador', async () => {
    rt.handlers.ytdlp_status = () => ({ version: '2026.11.23', updated: true })
    rt.handlers.ytdlp_use_bundled = () => ({ version: '2026.03.17', updated: false })
    await render()
    expect(versionLine()).toBe('2026.11.23 · updated')

    await click(button('Use the bundled version'))
    expect(rt.calls).toContain('ytdlp_use_bundled')
    expect(versionLine()).toBe('2026.03.17 · bundled with Monet')
    expect(host.textContent).toContain('Using the bundled version (2026.03.17).')
    expect(button('Use the bundled version')).toBeUndefined()
  })

  it('binário que não responde: a linha diz que a versão não está disponível', async () => {
    rt.handlers.ytdlp_status = () => ({ version: null, updated: false })
    await render()
    expect(versionLine()).toBe('unavailable · bundled with Monet')
  })
})
