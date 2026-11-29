import { describe, expect, it } from 'vitest'
import { newLibraryFolder } from './useChat'

// A pasta de chat de um item do Library nasce com o system prompt do formato:
// o de leitura num livro, o de estudo num vídeo. Títulos inventados.
describe('newLibraryFolder', () => {
  it('a book folder gets the reading prompt', () => {
    const folder = newLibraryFolder({ kind: 'book', id: 'book-1', title: 'Le pain du matin' }, 'pt-BR')
    expect(folder.name).toBe('Library - Le pain du matin')
    expect(folder.systemPromptMode).toBe('replace')
    expect(folder.systemPrompt).toContain("Monet's reading assistant")
    expect(folder.systemPrompt).toContain('highlights')
    expect(folder.systemPrompt).toContain("Always respond in the user's language: pt-BR.")
  })

  it('a video folder gets the video prompt, without pages or highlights', () => {
    const folder = newLibraryFolder({ kind: 'book', id: 'video-1', title: 'Atelier Ardoise', format: 'video' }, 'pt-BR')
    expect(folder.name).toBe('Library - Atelier Ardoise')
    expect(folder.systemPromptMode).toBe('replace')
    const prompt = folder.systemPrompt ?? ''
    expect(prompt).toContain('transcript')
    expect(prompt).toContain('mm:ss')
    expect(prompt).toContain('transcription error')
    expect(prompt).toContain("Always respond in the user's language: pt-BR.")
    expect(prompt).not.toMatch(/highlight|page/i)
  })

  it('an untitled item gets a name for its kind', () => {
    expect(newLibraryFolder({ kind: 'book', id: 'b', title: '  ' }, 'en').name).toBe('Library - Untitled book')
    expect(newLibraryFolder({ kind: 'book', id: 'v', title: '', format: 'video' }, 'en').name).toBe(
      'Library - Untitled video',
    )
  })
})
