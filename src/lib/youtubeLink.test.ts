import { describe, expect, it } from 'vitest'
import { canonicalWatchUrl, parseYoutubeLink } from './youtubeLink'

// Todo id e link daqui é inventado.
const ID = 'EXAMPLEID01'

function video(patch: { startSec?: number; fromPlaylist?: boolean } = {}) {
  return { ok: true, videoId: ID, startSec: 0, fromPlaylist: false, ...patch }
}

describe('parseYoutubeLink', () => {
  it('aceita cada forma de link de vídeo', () => {
    for (const link of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}`,
      `http://www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?feature=share&v=${ID}`,
      `https://youtu.be/${ID}`,
      `https://www.youtube.com/live/${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
    ]) {
      expect(parseYoutubeLink(link), link).toEqual(video())
    }
  })

  it('aceita o link sem o protocolo e com espaço em volta', () => {
    expect(parseYoutubeLink(`  youtu.be/${ID}\n`)).toEqual(video())
    expect(parseYoutubeLink(`www.youtube.com/watch?v=${ID}`)).toEqual(video())
  })

  it('lê o tempo inicial nas quatro escritas, por `t` ou por `start`', () => {
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=90`)).toEqual(video({ startSec: 90 }))
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=90s`)).toEqual(video({ startSec: 90 }))
    expect(parseYoutubeLink(`https://www.youtube.com/watch?v=${ID}&t=1m30s`)).toEqual(video({ startSec: 90 }))
    expect(parseYoutubeLink(`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`)).toEqual(video({ startSec: 3723 }))
    expect(parseYoutubeLink(`https://www.youtube.com/embed/${ID}?start=45`)).toEqual(video({ startSec: 45 }))
  })

  it('tempo inicial que não se entende vale zero', () => {
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=soon`)).toEqual(video())
    expect(parseYoutubeLink(`https://youtu.be/${ID}?t=`)).toEqual(video())
  })

  it('link de vídeo dentro de uma playlist: o vídeo entra, marcado', () => {
    expect(parseYoutubeLink(`https://www.youtube.com/watch?v=${ID}&list=EXAMPLELIST1`)).toEqual(
      video({ fromPlaylist: true }),
    )
    expect(parseYoutubeLink(`https://youtu.be/${ID}?list=EXAMPLELIST1&t=10`)).toEqual(
      video({ fromPlaylist: true, startSec: 10 }),
    )
  })

  it('recusa o link de playlist sem vídeo', () => {
    const playlist = { ok: false, reason: 'playlist' }
    expect(parseYoutubeLink('https://www.youtube.com/playlist?list=EXAMPLELIST1')).toEqual(playlist)
    expect(parseYoutubeLink('https://www.youtube.com/watch?list=EXAMPLELIST1')).toEqual(playlist)
    expect(parseYoutubeLink('https://www.youtube.com/embed/videoseries?list=EXAMPLELIST1')).toEqual(playlist)
  })

  it('recusa Shorts pela forma do link', () => {
    expect(parseYoutubeLink(`https://www.youtube.com/shorts/${ID}`)).toEqual({ ok: false, reason: 'shorts' })
    expect(parseYoutubeLink(`youtube.com/shorts/${ID}?feature=share`)).toEqual({ ok: false, reason: 'shorts' })
  })

  it('recusa o que não é link de vídeo do YouTube', () => {
    const invalid = { ok: false, reason: 'invalid' }
    for (const link of [
      '',
      '   ',
      'not a link',
      ID,
      'https://example.com/video/123',
      `https://example.com/watch?v=${ID}`,
      `https://notyoutube.com/watch?v=${ID}`,
      `https://youtube.com.example.com/watch?v=${ID}`,
      'https://www.youtube.com/',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/watch?v=${ID}extra`,
      'https://www.youtube.com/watch?v=EXAMPLE!D01',
      'https://www.youtube.com/@examplechannel',
      'https://youtu.be/',
    ]) {
      expect(parseYoutubeLink(link), link).toEqual(invalid)
    }
  })
})

describe('canonicalWatchUrl', () => {
  it('monta sempre a mesma forma de link', () => {
    expect(canonicalWatchUrl(ID)).toBe('https://www.youtube.com/watch?v=EXAMPLEID01')
    expect(parseYoutubeLink(canonicalWatchUrl(ID))).toEqual(video())
  })
})
