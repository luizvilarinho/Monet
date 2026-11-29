import { useEffect, useRef, useState } from 'react'
import type { VideoBook } from '../types'
import {
  readyNotes,
  registerVideoBook,
  removeStudyItem,
  videoStudyList,
  type VideoStudyItem,
} from '../lib/videoStudy'
import type { VideoFile } from '../lib/videoTranscript'

// O último vídeo que virou livro; `seq` distingue um aviso do seguinte.
export interface VideoStudyReady {
  seq: number
  bookId: string
  title: string
  language: string
  notes: string[]
}

// Vídeos a caminho do Library, montado no App: o job roda no Rust e termina
// mesmo com o Library desmontado.
export interface VideoStudyState {
  // Itens em preparo ou à espera de uma escolha (os cancelados ficam de fora).
  items: VideoStudyItem[]
  // Sobe quando um vídeo vira livro: o Library relê a lista de livros.
  booksRevision: number
  lastReady: VideoStudyReady | null
  // Itens prontos cujo registro falhou, com a mensagem.
  registerErrors: Record<string, string>
}

// Ids com o registro ou a remoção já iniciados; saem quando o item some da
// lista, ou quando a operação falha. No escopo do módulo, para o efeito dobrado
// do StrictMode e duas leituras seguidas da lista não repetirem o trabalho.
const handled = new Set<string>()

function isReady(item: VideoStudyItem): boolean {
  return item.status === 'done' && item.outcome === 'ready'
}

// `revision` é o do `useMincerJob`: muda a cada evento da fila.
export function useVideoStudy(
  revision: number,
  onReady: (book: VideoBook, file: VideoFile) => void,
): VideoStudyState {
  const [items, setItems] = useState<VideoStudyItem[]>([])
  const [booksRevision, setBooksRevision] = useState(0)
  const [lastReady, setLastReady] = useState<VideoStudyReady | null>(null)
  const [registerErrors, setRegisterErrors] = useState<Record<string, string>>({})
  // Espelho de `registerErrors` para as respostas assíncronas.
  const errorsRef = useRef(registerErrors)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const requestRef = useRef(0)
  const readySeqRef = useRef(0)

  useEffect(() => {
    const setErrors = (next: Record<string, string>) => {
      errorsRef.current = next
      setRegisterErrors(next)
    }

    const request = ++requestRef.current
    void videoStudyList()
      .then((list) => {
        // Uma leitura mais nova já saiu: esta resposta está velha.
        if (request !== requestRef.current) return
        setItems(list.filter((item) => item.status !== 'cancelled'))

        const listed = new Set(list.map((item) => item.id))
        for (const id of handled) {
          if (!listed.has(id)) handled.delete(id)
        }
        // O erro de registro vale enquanto o item está pronto: o "Try again" o
        // põe de volta na fila, e o registro é tentado de novo quando ele termina.
        const ready = new Set(list.filter(isReady).map((item) => item.id))
        const kept = Object.fromEntries(Object.entries(errorsRef.current).filter(([id]) => ready.has(id)))
        if (Object.keys(kept).length !== Object.keys(errorsRef.current).length) setErrors(kept)

        for (const item of list) {
          if (handled.has(item.id)) continue
          if (item.status === 'cancelled') {
            handled.add(item.id)
            void removeStudyItem(item).catch((err) => {
              handled.delete(item.id)
              console.error('failed to remove a cancelled video', err)
            })
          } else if (isReady(item) && !(item.id in errorsRef.current)) {
            handled.add(item.id)
            void registerVideoBook(item)
              .then((registered) => {
                setItems((prev) => prev.filter((other) => other.id !== item.id))
                // O livro já existia (o item tinha sobrado na fila): nada a avisar.
                if (!registered) return
                const { book, file } = registered
                setBooksRevision((n) => n + 1)
                setLastReady({
                  seq: ++readySeqRef.current,
                  bookId: book.id,
                  title: book.title,
                  language: book.language ?? '',
                  notes: readyNotes(file),
                })
                onReadyRef.current(book, file)
              })
              .catch((err) => {
                handled.delete(item.id)
                setErrors({
                  ...errorsRef.current,
                  [item.id]: err instanceof Error ? err.message : String(err),
                })
              })
          }
        }
      })
      .catch((err) => console.error('failed to list the videos being added', err))
  }, [revision])

  return { items, booksRevision, lastReady, registerErrors }
}
