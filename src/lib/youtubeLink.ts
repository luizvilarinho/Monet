// Link de vídeo do YouTube colado no "Add video" do Library. Funções puras.

export type YoutubeLink =
  | { ok: true; videoId: string; startSec: number; fromPlaylist: boolean }
  | { ok: false; reason: 'invalid' | 'playlist' | 'shorts' }

const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
])

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
// "90", "90s", "1m30s", "1h2m3s".
const START_TIME = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/
// O embed de uma playlist usa este nome no lugar do id (e ele tem 11 caracteres).
const PLAYLIST_EMBED = 'videoseries'

function parseStart(value: string | null): number {
  const match = value ? START_TIME.exec(value) : null
  if (!match) return 0
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)
}

export function parseYoutubeLink(input: string): YoutubeLink {
  const text = input.trim()
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  // O `URL` já devolve o host em minúsculas.
  if (!HOSTS.has(url.hostname)) return { ok: false, reason: 'invalid' }

  const segments = url.pathname.split('/').filter(Boolean)
  const hasList = url.searchParams.has('list')
  let videoId: string | null = null
  if (url.hostname === 'youtu.be') {
    videoId = segments[0] ?? null
  } else if (segments[0] === 'shorts') {
    return { ok: false, reason: 'shorts' }
  } else if (segments[0] === 'watch') {
    videoId = url.searchParams.get('v')
  } else if (segments[0] === 'live' || segments[0] === 'embed') {
    videoId = segments[1] ?? null
  }

  if (!videoId || !VIDEO_ID.test(videoId) || videoId === PLAYLIST_EMBED) {
    return { ok: false, reason: hasList ? 'playlist' : 'invalid' }
  }
  return {
    ok: true,
    videoId,
    startSec: parseStart(url.searchParams.get('t') ?? url.searchParams.get('start')),
    fromPlaylist: hasList,
  }
}

export function canonicalWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}
