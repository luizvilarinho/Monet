import { Fragment, memo, useEffect, useRef, type MouseEvent } from 'react'
import { formatClock, type VideoTranscript } from '../../lib/videoTranscript'
import styles from './VideoReader.module.css'

interface TranscriptSheetProps {
  transcript: VideoTranscript
  fontScale: number
  onParagraphTime: (paragraph: number) => void
  // Um clique simples numa frase (nem duplo clique, nem o fim de uma seleção).
  onSentenceClick: (sentence: number) => void
}

const BASE_FONT_PX = 16
// Espera para saber se o clique vira duplo clique (que só seleciona a palavra).
const SENTENCE_CLICK_DELAY_MS = 250

function hasSelection(): boolean {
  const selection = document.getSelection()
  return selection !== null && !selection.isCollapsed
}

// O texto da transcrição, em elementos React (sem innerHTML). O DOM é fixo, porque
// a seleção e as marcas dependem dele:
// - um <p data-p> por parágrafo; dentro dele, um <span data-s> por frase, com um
//   único nó de texto, e um nó de texto " " entre as frases, fora dos spans;
// - o tempo do parágrafo é um <button data-time> fora do <p> e sem nó de texto
//   (o rótulo vem do CSS);
// - o título do capítulo é um <h3> antes do parágrafo.
// Não recebe nada que mude com o tempo do vídeo.
export const TranscriptSheet = memo(function TranscriptSheet({
  transcript,
  fontScale,
  onParagraphTime,
  onSentenceClick,
}: TranscriptSheetProps) {
  const { sentences, paragraphs } = transcript
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current)
    }
  }, [])

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current)
    clickTimerRef.current = null
    const span = (event.target as Element).closest('[data-s]')
    // O segundo clique de um duplo clique cancela o primeiro; o clique que
    // termina uma seleção não é um pedido para ir à frase.
    if (!span || event.detail > 1 || hasSelection()) return
    const sentence = Number(span.getAttribute('data-s'))
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null
      if (!hasSelection()) onSentenceClick(sentence)
    }, SENTENCE_CLICK_DELAY_MS)
  }

  return (
    <div
      className={styles.transcript}
      style={{ fontSize: `${Math.round(BASE_FONT_PX * fontScale * 10) / 10}px` }}
      onClick={handleClick}
    >
      {paragraphs.map((paragraph) => {
        const time = formatClock(paragraph.start)
        const label = `Play from ${time}`
        return (
          <Fragment key={paragraph.index}>
            {paragraph.chapterTitle && <h3 className={styles.chapterTitle}>{paragraph.chapterTitle}</h3>}
            <button
              type="button"
              className={styles.paragraphTime}
              data-time={time}
              title={label}
              aria-label={label}
              onClick={() => onParagraphTime(paragraph.index)}
            />
            <p className={styles.paragraph} data-p={paragraph.index}>
              {sentences.slice(paragraph.first, paragraph.last).map((sentence, i) => (
                <Fragment key={sentence.index}>
                  {i > 0 && ' '}
                  <span data-s={sentence.index}>{sentence.text}</span>
                </Fragment>
              ))}
            </p>
          </Fragment>
        )
      })}
    </div>
  )
})
