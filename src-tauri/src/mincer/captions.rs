// Detalhes e legendas de um vídeo do YouTube pelo yt-dlp, para o estudo de
// vídeo do Library (study.rs): escolha da faixa e palavras com tempo.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};

use super::sidecar::{self, JobCtx, JobError};
use super::youtube::EXTRACTOR_ARGS;

// Faixa automática da língua falada; as outras automáticas são traduções.
const ORIG_SUFFIX: &str = "-orig";
// `language_preference` que o yt-dlp dá à faixa de áudio original.
const ORIGINAL_AUDIO_PREFERENCE: i64 = 10;
// O yt-dlp grava a legenda como yt_subs.<faixa>.json3.
const CAPTIONS_FILE_PREFIX: &str = "yt_subs.";
const CAPTIONS_FILE_SUFFIX: &str = ".json3";
// Sinais soltos que pertencem à palavra seguinte.
const OPENING_MARKS: [char; 9] = ['«', '(', '[', '“', '‘', '¿', '¡', '—', '–'];
const SENTENCE_END_MARKS: [char; 4] = ['.', '!', '?', '…'];
// Com menos de uma palavra em fim de frase a cada 40, o texto veio sem pontuação.
const WORDS_PER_SENTENCE_END: usize = 40;
// Legenda automática: a palavra dura 250 ms mais 90 ms por caractere, entre
// 300 e 1500 ms, ou até a palavra seguinte começar.
const WORD_BASE_MS: u64 = 250;
const WORD_CHAR_MS: u64 = 90;
const WORD_MIN_MS: u64 = 300;
const WORD_MAX_MS: u64 = 1500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Chapter {
    pub(crate) start_sec: u64,
    pub(crate) title: String,
}

#[derive(Debug)]
pub(crate) struct VideoInfo {
    pub(crate) video_id: String,
    pub(crate) title: String,
    pub(crate) channel: String,
    pub(crate) duration_sec: u64,
    // Campo `language` do yt-dlp. Num vídeo dublado é a língua da dublagem,
    // não a falada.
    pub(crate) language_hint: String,
    pub(crate) is_live: bool,
    pub(crate) embeddable: bool,
    pub(crate) chapters: Vec<Chapter>,
    // Chaves das faixas do autor e das automáticas `-orig`, em ordem alfabética.
    pub(crate) author_langs: Vec<String>,
    pub(crate) orig_langs: Vec<String>,
    // Língua da faixa de áudio original, quando o yt-dlp a marca.
    pub(crate) original_audio: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum TrackKind {
    Author,
    Auto,
}

#[derive(Debug, PartialEq)]
pub(crate) struct Track {
    pub(crate) key: String,
    pub(crate) kind: TrackKind,
    pub(crate) language: String,
}

#[derive(Debug, PartialEq)]
pub(crate) enum TrackChoice {
    Use(Track),
    // Só há legenda do autor, e nenhuma é da língua falada (ou não se sabe qual é).
    OtherLanguages(Vec<String>),
    // Mais de uma faixa `-orig`, sem saber qual é a do áudio original.
    ChooseLanguage(Vec<String>),
    None,
}

#[derive(Debug, PartialEq)]
pub(crate) struct TimedWord {
    pub(crate) text: String,
    pub(crate) start_ms: u64,
    pub(crate) end_ms: u64,
}

// De onde vem o tempo de cada palavra.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Timing {
    Word,
    // Tempo de um bloco de texto, com as palavras interpoladas dentro dele.
    Block,
}

#[derive(Deserialize)]
struct RawInfo {
    id: Option<String>,
    title: Option<String>,
    channel: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    language: Option<String>,
    live_status: Option<String>,
    is_live: Option<bool>,
    // Verdadeiro, falso, nulo ou um texto com o critério.
    playable_in_embed: Option<serde_json::Value>,
    chapters: Option<Vec<RawChapter>>,
    subtitles: Option<BTreeMap<String, IgnoredAny>>,
    automatic_captions: Option<BTreeMap<String, IgnoredAny>>,
    formats: Option<Vec<RawFormat>>,
}

#[derive(Deserialize)]
struct RawChapter {
    start_time: Option<f64>,
    title: Option<String>,
}

#[derive(Deserialize)]
struct RawFormat {
    language: Option<String>,
    language_preference: Option<i64>,
}

// "fr-orig" e "fr-FR" viram "fr".
fn base_lang(key: &str) -> String {
    let key = key.strip_suffix(ORIG_SUFFIX).unwrap_or(key);
    key.split(['-', '_'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
}

// Saída de `yt-dlp --dump-single-json`. Só o id é obrigatório: um campo que
// falta empobrece o item (sem capítulos, língua a escolher), não o derruba.
pub(crate) fn parse_info(json: &str) -> Result<VideoInfo, String> {
    let raw: RawInfo =
        serde_json::from_str(json).map_err(|e| format!("Unexpected answer from yt-dlp: {}", e))?;
    let video_id = raw
        .id
        .filter(|id| !id.is_empty())
        .ok_or_else(|| "yt-dlp returned no video id.".to_string())?;
    let is_live = raw.is_live == Some(true)
        || matches!(
            raw.live_status.as_deref(),
            Some("is_live" | "is_upcoming" | "post_live")
        );
    let chapters = raw
        .chapters
        .unwrap_or_default()
        .into_iter()
        .filter_map(|c| {
            Some(Chapter {
                start_sec: c.start_time?.max(0.0) as u64,
                title: c.title.unwrap_or_default().trim().to_string(),
            })
        })
        .collect();
    let author_langs = raw
        .subtitles
        .unwrap_or_default()
        .into_keys()
        .filter(|key| key != "live_chat")
        .collect();
    let orig_langs = raw
        .automatic_captions
        .unwrap_or_default()
        .into_keys()
        .filter(|key| key.ends_with(ORIG_SUFFIX))
        .collect();
    let original_audio = raw
        .formats
        .unwrap_or_default()
        .into_iter()
        .filter(|f| f.language_preference == Some(ORIGINAL_AUDIO_PREFERENCE))
        .filter_map(|f| f.language)
        .map(|language| base_lang(&language))
        .find(|language| !language.is_empty());
    Ok(VideoInfo {
        video_id,
        title: raw.title.unwrap_or_default().trim().to_string(),
        channel: raw
            .channel
            .filter(|c| !c.trim().is_empty())
            .or(raw.uploader)
            .unwrap_or_default()
            .trim()
            .to_string(),
        duration_sec: raw.duration.unwrap_or(0.0).max(0.0).round() as u64,
        language_hint: raw.language.as_deref().map(base_lang).unwrap_or_default(),
        is_live,
        embeddable: raw.playable_in_embed != Some(serde_json::Value::Bool(false)),
        chapters,
        author_langs,
        orig_langs,
        original_audio,
    })
}

// Língua falada no vídeo, quando dá para saber. Com uma faixa `-orig`, é a
// dela; com mais de uma (dublagem automática), a do áudio original; sem
// nenhuma, o campo `language` ou a única língua das faixas do autor.
pub(crate) fn spoken_language(info: &VideoInfo, original_audio: Option<&str>) -> Option<String> {
    match info.orig_langs.as_slice() {
        [only] => Some(base_lang(only)),
        [] if !info.language_hint.is_empty() => Some(info.language_hint.clone()),
        [] => {
            let mut languages: BTreeSet<String> =
                info.author_langs.iter().map(|k| base_lang(k)).collect();
            let only = languages.pop_first();
            only.filter(|_| languages.is_empty())
        }
        _ => original_audio
            .filter(|audio| info.orig_langs.iter().any(|k| base_lang(k) == *audio))
            .map(str::to_string),
    }
}

// Legenda do autor na língua falada; senão a automática `-orig` dela. Nunca
// uma automática traduzida, e nunca uma língua escolhida em silêncio: na
// dúvida, quem escolhe é o usuário (`forced` é a chave que ele escolheu).
pub(crate) fn choose_track(
    info: &VideoInfo,
    forced: Option<&str>,
    original_audio: Option<&str>,
) -> TrackChoice {
    let track = |key: &str, kind: TrackKind| {
        TrackChoice::Use(Track {
            key: key.to_string(),
            kind,
            language: base_lang(key),
        })
    };
    if let Some(key) = forced {
        if info.author_langs.iter().any(|k| k == key) {
            return track(key, TrackKind::Author);
        }
        if key.ends_with(ORIG_SUFFIX) && info.orig_langs.iter().any(|k| k == key) {
            return track(key, TrackKind::Auto);
        }
        return TrackChoice::None;
    }
    let other_languages = || {
        if info.author_langs.is_empty() {
            TrackChoice::None
        } else {
            TrackChoice::OtherLanguages(info.author_langs.clone())
        }
    };
    let Some(language) = spoken_language(info, original_audio) else {
        return if info.orig_langs.len() > 1 {
            TrackChoice::ChooseLanguage(info.orig_langs.clone())
        } else {
            other_languages()
        };
    };
    let of_language = |keys: &[String]| {
        keys.iter()
            .find(|k| **k == language)
            .or_else(|| keys.iter().filter(|k| base_lang(k) == language).min())
            .cloned()
    };
    if let Some(key) = of_language(&info.author_langs) {
        return track(&key, TrackKind::Author);
    }
    if let Some(key) = of_language(&info.orig_langs) {
        return track(&key, TrackKind::Auto);
    }
    other_languages()
}

// A leitura normal usa os clientes do Mincer. Com `default_clients`, os
// clientes padrão do yt-dlp: só eles dizem qual é o áudio original de um vídeo
// dublado.
pub(crate) async fn fetch_info(
    ctx: &JobCtx,
    yt_dlp: &Path,
    url: &str,
    default_clients: bool,
) -> Result<VideoInfo, JobError> {
    let mut cmd = sidecar::command(yt_dlp);
    cmd.args([
        "--skip-download",
        "--no-playlist",
        "--no-warnings",
        "--dump-single-json",
    ]);
    if !default_clients {
        cmd.args(["--extractor-args", EXTRACTOR_ARGS]);
    }
    cmd.args(["--", url]);
    let read = async {
        let output = sidecar::run(ctx, cmd).await?;
        parse_info(&String::from_utf8_lossy(&output.stdout)).map_err(JobError::Failed)
    };
    read.await
        .map_err(|e| e.context("Could not read the video"))
}

// A chave da faixa vai ao yt-dlp como valor de opção e entra no nome do arquivo.
pub(crate) fn valid_track_key(key: &str) -> bool {
    (2..=20).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn caption_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            name.starts_with(CAPTIONS_FILE_PREFIX) && name.ends_with(CAPTIONS_FILE_SUFFIX)
        })
        .map(|entry| entry.path())
        .collect()
}

// Baixa a faixa em json3 para a pasta do item e devolve o conteúdo.
pub(crate) async fn download_captions(
    ctx: &JobCtx,
    yt_dlp: &Path,
    url: &str,
    track: &Track,
    dir: &Path,
) -> Result<String, JobError> {
    if !valid_track_key(&track.key) {
        return Err(JobError::Failed("This caption track can't be used.".into()));
    }
    // Sobra de uma tentativa anterior, talvez de outra faixa.
    for old in caption_files(dir) {
        let _ = fs::remove_file(old);
    }
    let mut cmd = sidecar::command(yt_dlp);
    cmd.args([
        "--skip-download",
        "--no-playlist",
        "--no-warnings",
        "--extractor-args",
        EXTRACTOR_ARGS,
    ])
    .arg(match track.kind {
        TrackKind::Author => "--write-subs",
        TrackKind::Auto => "--write-auto-subs",
    })
    .args([
        "--sub-langs",
        track.key.as_str(),
        "--sub-format",
        "json3",
        "-o",
    ])
    .arg(dir.join(format!("{}%(ext)s", CAPTIONS_FILE_PREFIX)))
    .args(["--", url]);
    let download = async {
        sidecar::run(ctx, cmd).await?;
        let path = caption_files(dir)
            .into_iter()
            .next()
            .ok_or_else(|| JobError::Failed("yt-dlp did not produce the captions file.".into()))?;
        fs::read_to_string(path)
            .map_err(|e| JobError::Failed(format!("Could not read the captions file: {}", e)))
    };
    download
        .await
        .map_err(|e| e.context("Could not get the captions"))
}

#[derive(Deserialize)]
struct Json3 {
    #[serde(default)]
    events: Vec<Json3Event>,
}

#[derive(Deserialize)]
struct Json3Event {
    #[serde(rename = "tStartMs", default)]
    start_ms: u64,
    #[serde(rename = "dDurationMs", default)]
    duration_ms: u64,
    // Quebra de linha da legenda rolante: repete a posição, sem texto novo.
    #[serde(rename = "aAppend")]
    append: Option<IgnoredAny>,
    #[serde(default)]
    segs: Vec<Json3Seg>,
}

#[derive(Deserialize)]
struct Json3Seg {
    #[serde(default)]
    utf8: String,
    #[serde(rename = "tOffsetMs", default)]
    offset_ms: u64,
}

// "[Música]" e "[ __ ]" (palavra censurada) são marcas da legenda automática,
// não fala.
fn is_mark(text: &str) -> bool {
    text.starts_with('[') && text.ends_with(']')
}

// Automática: cada segmento traz o seu início; o fim é estimado depois.
fn auto_words(events: Vec<Json3Event>) -> Vec<TimedWord> {
    let mut words = Vec::new();
    for event in events {
        for seg in event.segs {
            let text = seg.utf8.trim();
            if is_mark(text) {
                continue;
            }
            let start_ms = event.start_ms.saturating_add(seg.offset_ms);
            for word in text.split_whitespace().filter(|word| !is_mark(word)) {
                words.push(TimedWord {
                    text: word.to_string(),
                    start_ms,
                    end_ms: start_ms,
                });
            }
        }
    }
    words
}

// Palavras de um bloco de texto que só tem o tempo do bloco: cada uma fica com
// a parte que os seus caracteres ocupam no texto.
pub(crate) fn block_words(text: &str, start_ms: u64, duration_ms: u64) -> Vec<TimedWord> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    if tokens.is_empty() {
        return Vec::new();
    }
    let lengths: Vec<u64> = tokens.iter().map(|t| t.chars().count() as u64).collect();
    let total = lengths.iter().sum::<u64>() + tokens.len() as u64 - 1;
    // Tempos vindos da rede: a conta não estoura com um valor absurdo.
    let at = |chars: u64| {
        start_ms.saturating_add((duration_ms as u128 * chars as u128 / total as u128) as u64)
    };
    let mut words = Vec::with_capacity(tokens.len());
    let mut offset = 0;
    for (token, length) in tokens.iter().zip(lengths) {
        words.push(TimedWord {
            text: token.to_string(),
            start_ms: at(offset),
            end_ms: at(offset + length),
        });
        offset += length + 1;
    }
    words
}

// Autor: o tempo é do bloco da legenda.
fn author_words(events: Vec<Json3Event>) -> Vec<TimedWord> {
    let mut words = Vec::new();
    for event in events {
        let text: String = event.segs.iter().map(|seg| seg.utf8.as_str()).collect();
        words.extend(block_words(&text, event.start_ms, event.duration_ms));
    }
    words
}

fn estimate_ends(words: &mut [TimedWord]) {
    for i in 0..words.len() {
        let length = words[i].text.chars().count() as u64;
        let spoken = (WORD_BASE_MS + WORD_CHAR_MS * length).clamp(WORD_MIN_MS, WORD_MAX_MS);
        let end = words[i].start_ms.saturating_add(spoken);
        words[i].end_ms = match words.get(i + 1) {
            Some(next) => end.min(next.start_ms),
            None => end,
        };
    }
}

// Legenda em json3 para palavras com tempo, com inícios não decrescentes.
pub(crate) fn parse_json3(json: &str, kind: TrackKind) -> Result<Vec<TimedWord>, String> {
    let file: Json3 =
        serde_json::from_str(json).map_err(|e| format!("Invalid captions file: {}", e))?;
    let events: Vec<Json3Event> = file
        .events
        .into_iter()
        .filter(|e| e.append.is_none())
        .collect();
    let mut words = match kind {
        TrackKind::Auto => auto_words(events),
        TrackKind::Author => author_words(events),
    };
    keep_in_order(&mut words);
    let mut merged = merge_loose_words(words);
    if kind == TrackKind::Auto {
        estimate_ends(&mut merged);
    }
    Ok(merged)
}

// Inícios não decrescentes e fim nunca antes do início: uma palavra que
// voltaria no tempo fica com o início da anterior.
pub(crate) fn keep_in_order(words: &mut [TimedWord]) {
    let mut floor = 0;
    for word in words {
        word.start_ms = word.start_ms.max(floor);
        word.end_ms = word.end_ms.max(word.start_ms);
        floor = word.start_ms;
    }
}

// O sinal solto entra no texto da palavra vizinha, que mantém o seu tempo.
pub(crate) fn merge_loose_words(words: Vec<TimedWord>) -> Vec<TimedWord> {
    let texts: Vec<String> = words.iter().map(|w| w.text.clone()).collect();
    merge_loose(&texts)
        .into_iter()
        .map(|(text, owner)| TimedWord {
            text,
            start_ms: words[owner].start_ms,
            end_ms: words[owner].end_ms,
        })
        .collect()
}

fn is_loose(token: &str) -> bool {
    !token.chars().any(char::is_alphanumeric)
}

// Cada palavra com os sinais soltos colados, e o índice do pedaço que é a palavra.
fn merge_loose(tokens: &[String]) -> Vec<(String, usize)> {
    let mut merged: Vec<(String, usize)> = Vec::new();
    // Sinais à espera da palavra seguinte.
    let mut pending = String::new();
    for (index, token) in tokens.iter().enumerate() {
        if !is_loose(token) {
            let text = if pending.is_empty() {
                token.clone()
            } else {
                format!("{} {}", pending, token)
            };
            pending.clear();
            merged.push((text, index));
            continue;
        }
        let opens = token
            .chars()
            .next_back()
            .is_some_and(|c| OPENING_MARKS.contains(&c));
        match merged.last_mut() {
            Some((previous, _)) if pending.is_empty() && !opens => {
                previous.push(' ');
                previous.push_str(token);
            }
            _ => {
                if !pending.is_empty() {
                    pending.push(' ');
                }
                pending.push_str(token);
            }
        }
    }
    if !pending.is_empty() {
        match merged.last_mut() {
            Some((previous, _)) => {
                previous.push(' ');
                previous.push_str(&pending);
            }
            // Só sinais, sem nenhuma palavra: ficam juntos num pedaço.
            None => merged.push((pending, 0)),
        }
    }
    merged
}

// Um pedaço sem letra nem dígito ("?", "»") se junta, com um espaço, à palavra
// anterior; um sinal de abertura ("«", "¿"), à seguinte.
pub(crate) fn merge_loose_punctuation(tokens: Vec<String>) -> Vec<String> {
    merge_loose(&tokens)
        .into_iter()
        .map(|(text, _)| text)
        .collect()
}

pub(crate) fn needs_punctuation(words: &[TimedWord]) -> bool {
    let sentence_ends = words
        .iter()
        .filter(|w| w.text.ends_with(SENTENCE_END_MARKS))
        .count();
    sentence_ends * WORDS_PER_SENTENCE_END < words.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    const INFO: &str = r#"{
        "id": "EXAMPLEID01",
        "title": " Le pain du matin, pas à pas ",
        "channel": "Atelier Ardoise",
        "uploader": "Atelier Ardoise TV",
        "duration": 162,
        "language": "fr-FR",
        "live_status": "not_live",
        "is_live": false,
        "playable_in_embed": true,
        "thumbnail": "https://example.invalid/thumb.jpg",
        "chapters": [
            {"start_time": 0.0, "end_time": 60.0, "title": "Avant l'aube"},
            {"start_time": 60, "title": "Le levain", "end_time": 162}
        ],
        "subtitles": {
            "fr": [{"ext": "json3", "url": "https://example.invalid/fr", "name": "French"}],
            "en-GB": [{"ext": "json3", "url": "https://example.invalid/en", "name": "English"}],
            "live_chat": [{"ext": "json", "url": "https://example.invalid/chat"}]
        },
        "automatic_captions": {
            "en": [{"ext": "json3", "url": "https://example.invalid/a-en", "name": "English"}],
            "fr": [{"ext": "json3", "url": "https://example.invalid/a-fr", "name": "French"}],
            "fr-orig": [{"ext": "json3", "url": "https://example.invalid/a-fr-orig", "name": "French (Original)"}]
        },
        "formats": [
            {"format_id": "18", "vcodec": "avc1", "acodec": "mp4a"},
            {"format_id": "251-0", "language": "en-US", "language_preference": -1, "format_note": "dubbed-auto"},
            {"format_id": "251-1", "language": "fr-FR", "language_preference": 10, "format_note": "original"}
        ]
    }"#;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn info(author: &[&str], orig: &[&str], language_hint: &str) -> VideoInfo {
        VideoInfo {
            video_id: "EXAMPLEID01".to_string(),
            title: "Le pain du matin".to_string(),
            channel: "Atelier Ardoise".to_string(),
            duration_sec: 162,
            language_hint: language_hint.to_string(),
            is_live: false,
            embeddable: true,
            chapters: Vec::new(),
            author_langs: strings(author),
            orig_langs: strings(orig),
            original_audio: None,
        }
    }

    fn used(key: &str, kind: TrackKind, language: &str) -> TrackChoice {
        TrackChoice::Use(Track {
            key: key.to_string(),
            kind,
            language: language.to_string(),
        })
    }

    fn word(text: &str, start_ms: u64, end_ms: u64) -> TimedWord {
        TimedWord {
            text: text.to_string(),
            start_ms,
            end_ms,
        }
    }

    #[test]
    fn info_reads_details_chapters_tracks_and_original_audio() {
        let info = parse_info(INFO).unwrap();
        assert_eq!(info.video_id, "EXAMPLEID01");
        assert_eq!(info.title, "Le pain du matin, pas à pas");
        assert_eq!(info.channel, "Atelier Ardoise");
        assert_eq!(info.duration_sec, 162);
        assert_eq!(info.language_hint, "fr");
        assert!(!info.is_live);
        assert!(info.embeddable);
        assert_eq!(
            info.chapters,
            vec![
                Chapter {
                    start_sec: 0,
                    title: "Avant l'aube".to_string()
                },
                Chapter {
                    start_sec: 60,
                    title: "Le levain".to_string()
                },
            ]
        );
        // live_chat não é legenda; das automáticas só contam as `-orig`.
        assert_eq!(info.author_langs, strings(&["en-GB", "fr"]));
        assert_eq!(info.orig_langs, strings(&["fr-orig"]));
        assert_eq!(info.original_audio.as_deref(), Some("fr"));
    }

    #[test]
    fn info_with_only_the_id_uses_defaults() {
        let info =
            parse_info(r#"{"id": "EXAMPLEID02", "chapters": null, "uploader": "Canal Brume"}"#)
                .unwrap();
        assert_eq!(info.title, "");
        assert_eq!(info.channel, "Canal Brume");
        assert_eq!(info.duration_sec, 0);
        assert_eq!(info.language_hint, "");
        assert!(!info.is_live);
        // Sem `playable_in_embed`, vale como permitido.
        assert!(info.embeddable);
        assert!(info.chapters.is_empty());
        assert!(info.author_langs.is_empty());
        assert!(info.orig_langs.is_empty());
        assert_eq!(info.original_audio, None);
    }

    #[test]
    fn info_without_an_id_or_with_broken_json_is_an_error() {
        assert!(parse_info(r#"{"title": "Sans identifiant"}"#).is_err());
        assert!(parse_info("ERROR: not json").is_err());
    }

    #[test]
    fn info_knows_live_streams_and_embed_restrictions() {
        for live in [
            r#"{"id": "EXAMPLEID03", "live_status": "is_live"}"#,
            r#"{"id": "EXAMPLEID03", "live_status": "is_upcoming"}"#,
            r#"{"id": "EXAMPLEID03", "live_status": "post_live"}"#,
            r#"{"id": "EXAMPLEID03", "is_live": true}"#,
        ] {
            assert!(parse_info(live).unwrap().is_live, "{live}");
        }
        assert!(
            !parse_info(r#"{"id": "EXAMPLEID03", "live_status": "was_live"}"#)
                .unwrap()
                .is_live
        );
        assert!(
            !parse_info(r#"{"id": "EXAMPLEID03", "playable_in_embed": false}"#)
                .unwrap()
                .embeddable
        );
        assert!(
            parse_info(r#"{"id": "EXAMPLEID03", "playable_in_embed": null}"#)
                .unwrap()
                .embeddable
        );
    }

    #[test]
    fn info_of_a_dubbed_video_lists_both_orig_tracks() {
        let info = parse_info(
            r#"{
                "id": "EXAMPLEID04",
                "language": "en-US",
                "automatic_captions": {"en-US-orig": [], "fr-orig": [], "de": [], "fr": []},
                "formats": [{"language": "en-US", "language_preference": -1}, {"vcodec": "avc1"}]
            }"#,
        )
        .unwrap();
        assert_eq!(info.orig_langs, strings(&["en-US-orig", "fr-orig"]));
        // A língua do campo `language` é a da dublagem; o áudio original não veio marcado.
        assert_eq!(info.language_hint, "en");
        assert_eq!(info.original_audio, None);
    }

    #[test]
    fn author_track_in_the_spoken_language_wins() {
        let video = info(&["en", "fr"], &["fr-orig"], "en");
        assert_eq!(
            choose_track(&video, None, None),
            used("fr", TrackKind::Author, "fr")
        );
    }

    #[test]
    fn automatic_track_is_used_without_an_author_track_in_the_spoken_language() {
        assert_eq!(
            choose_track(&info(&[], &["fr-orig"], ""), None, None),
            used("fr-orig", TrackKind::Auto, "fr")
        );
        // A legenda do autor em outra língua não passa na frente da fala original.
        assert_eq!(
            choose_track(&info(&["en", "es"], &["fr-orig"], ""), None, None),
            used("fr-orig", TrackKind::Auto, "fr")
        );
    }

    #[test]
    fn regional_variants_count_as_the_same_language() {
        assert_eq!(
            choose_track(&info(&["pt-PT", "pt-BR"], &["pt-orig"], ""), None, None),
            used("pt-BR", TrackKind::Author, "pt")
        );
        assert_eq!(
            choose_track(&info(&["pt-BR", "pt"], &["pt-BR-orig"], ""), None, None),
            used("pt", TrackKind::Author, "pt")
        );
        assert_eq!(
            choose_track(&info(&["es"], &["en-US-orig"], ""), None, None),
            used("en-US-orig", TrackKind::Auto, "en")
        );
    }

    #[test]
    fn without_orig_tracks_the_language_comes_from_the_hint_or_the_only_author_language() {
        assert_eq!(
            choose_track(&info(&["de", "fr"], &[], "fr"), None, None),
            used("fr", TrackKind::Author, "fr")
        );
        assert_eq!(
            choose_track(&info(&["de", "en"], &[], "fr"), None, None),
            TrackChoice::OtherLanguages(strings(&["de", "en"]))
        );
        assert_eq!(
            choose_track(&info(&["de"], &[], ""), None, None),
            used("de", TrackKind::Author, "de")
        );
        assert_eq!(
            choose_track(&info(&["en", "en-GB"], &[], ""), None, None),
            used("en", TrackKind::Author, "en")
        );
        assert_eq!(
            choose_track(&info(&["de", "en"], &[], ""), None, None),
            TrackChoice::OtherLanguages(strings(&["de", "en"]))
        );
    }

    #[test]
    fn dubbed_video_uses_the_original_audio_or_asks() {
        let video = info(&[], &["en-US-orig", "fr-orig"], "en");
        assert_eq!(
            choose_track(&video, None, Some("fr")),
            used("fr-orig", TrackKind::Auto, "fr")
        );
        let ask = TrackChoice::ChooseLanguage(strings(&["en-US-orig", "fr-orig"]));
        assert_eq!(choose_track(&video, None, None), ask);
        // Áudio original numa língua sem faixa `-orig`: não resolve a dúvida.
        assert_eq!(choose_track(&video, None, Some("de")), ask);
        assert_eq!(spoken_language(&video, Some("fr")).as_deref(), Some("fr"));
        assert_eq!(spoken_language(&video, None), None);
    }

    #[test]
    fn no_tracks_means_no_captions() {
        assert_eq!(
            choose_track(&info(&[], &[], "fr"), None, None),
            TrackChoice::None
        );
        assert_eq!(
            choose_track(&info(&[], &[], ""), None, None),
            TrackChoice::None
        );
    }

    #[test]
    fn forced_track_is_the_author_one_or_an_orig_one() {
        let video = info(&["en", "fr"], &["en-US-orig", "fr-orig"], "");
        assert_eq!(
            choose_track(&video, Some("en"), None),
            used("en", TrackKind::Author, "en")
        );
        assert_eq!(
            choose_track(&video, Some("en-US-orig"), None),
            used("en-US-orig", TrackKind::Auto, "en")
        );
        assert_eq!(choose_track(&video, Some("de"), None), TrackChoice::None);
        // Uma automática traduzida nunca é escolhida.
        assert_eq!(
            choose_track(&video, Some("de-orig"), None),
            TrackChoice::None
        );
    }

    #[test]
    fn track_keys_are_checked_before_they_reach_yt_dlp() {
        for key in ["fr", "fr-orig", "en-US-orig", "zh-Hans"] {
            assert!(valid_track_key(key), "{key}");
        }
        for key in [
            "",
            "f",
            "fr orig",
            "fr;x",
            "../fr",
            "fr_FR",
            "abcdefghij-abcdefghij",
        ] {
            assert!(!valid_track_key(key), "{key}");
        }
    }

    const AUTO: &str = r#"{
        "wireMagic": "pb3",
        "events": [
            {"tStartMs": 0, "dDurationMs": 4000, "id": 1, "wpWinPosId": 1, "wsWinStyleId": 1},
            {"tStartMs": 4000, "dDurationMs": 2500, "wWinId": 1, "segs": [
                {"utf8": "bonjour", "acAsrConf": 0},
                {"utf8": " à", "tOffsetMs": 350, "acAsrConf": 0},
                {"utf8": " tous", "tOffsetMs": 480, "acAsrConf": 0}
            ]},
            {"tStartMs": 4900, "dDurationMs": 100, "wWinId": 1, "aAppend": 1, "segs": [{"utf8": "\n"}]},
            {"tStartMs": 6000, "wWinId": 1, "segs": [
                {"utf8": "[Musique]"},
                {"utf8": " [ __ ]", "tOffsetMs": 200},
                {"utf8": " [rires] le pain", "tOffsetMs": 500},
                {"utf8": " lève", "tOffsetMs": 4000}
            ]}
        ]
    }"#;

    #[test]
    fn automatic_captions_give_one_timed_word_per_spoken_word() {
        let words = parse_json3(AUTO, TrackKind::Auto).unwrap();
        assert_eq!(
            words,
            vec![
                // O fim é o começo da palavra seguinte quando ela vem logo.
                word("bonjour", 4000, 4350),
                word("à", 4350, 4480),
                // Antes de uma pausa, o fim é estimado pelo tamanho da palavra.
                word("tous", 4480, 5090),
                // As marcas entre colchetes saem; duas palavras num segmento
                // começam juntas.
                word("le", 6500, 6500),
                word("pain", 6500, 7110),
                word("lève", 10000, 10610),
            ]
        );
    }

    #[test]
    fn estimated_end_of_a_long_word_is_capped() {
        let json =
            r#"{"events": [{"tStartMs": 1000, "segs": [{"utf8": "anticonstitutionnellement"}]}]}"#;
        assert_eq!(
            parse_json3(json, TrackKind::Auto).unwrap(),
            vec![word("anticonstitutionnellement", 1000, 2500)]
        );
    }

    #[test]
    fn a_word_never_starts_before_the_previous_one() {
        let json = r#"{"events": [
            {"tStartMs": 5000, "segs": [{"utf8": "un"}]},
            {"tStartMs": 4000, "segs": [{"utf8": "deux"}]},
            {"tStartMs": 9000, "segs": [{"utf8": "trois"}]}
        ]}"#;
        let starts: Vec<u64> = parse_json3(json, TrackKind::Auto)
            .unwrap()
            .iter()
            .map(|w| w.start_ms)
            .collect();
        assert_eq!(starts, vec![5000, 5000, 9000]);
    }

    #[test]
    fn author_captions_spread_the_block_time_over_its_words() {
        let json = r#"{"events": [
            {"tStartMs": 1000, "dDurationMs": 3000, "segs": [{"utf8": "Bonjour à tous,\net bienvenue !"}]},
            {"tStartMs": 4500, "dDurationMs": 1200, "segs": [{"utf8": "On commence."}]}
        ]}"#;
        let words = parse_json3(json, TrackKind::Author).unwrap();
        assert_eq!(
            words,
            vec![
                // 30 caracteres em 3000 ms: 100 ms por caractere, espaços incluídos.
                word("Bonjour", 1000, 1700),
                word("à", 1800, 1900),
                word("tous,", 2000, 2500),
                word("et", 2600, 2800),
                // O "!" solto entra no texto; o tempo é o da palavra.
                word("bienvenue !", 2900, 3800),
                word("On", 4500, 4700),
                word("commence.", 4800, 5700),
            ]
        );
        assert!(!needs_punctuation(&words));
    }

    #[test]
    fn absurd_times_in_the_file_do_not_overflow() {
        let max = u64::MAX;
        let auto = format!(
            r#"{{"events": [{{"tStartMs": {max}, "segs": [{{"utf8": "un", "tOffsetMs": {max}}}]}}]}}"#
        );
        assert_eq!(
            parse_json3(&auto, TrackKind::Auto).unwrap(),
            vec![word("un", max, max)]
        );
        let author = format!(
            r#"{{"events": [{{"tStartMs": 1000, "dDurationMs": {max}, "segs": [{{"utf8": "un deux"}}]}}]}}"#
        );
        let words = parse_json3(&author, TrackKind::Author).unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[1].end_ms, max);
    }

    #[test]
    fn empty_or_missing_events_give_no_words() {
        assert!(parse_json3(r#"{"wireMagic": "pb3"}"#, TrackKind::Auto)
            .unwrap()
            .is_empty());
        assert!(parse_json3(
            r#"{"events": [{"tStartMs": 0, "segs": [{"utf8": "\n"}]}]}"#,
            TrackKind::Author
        )
        .unwrap()
        .is_empty());
        assert!(parse_json3("<html>", TrackKind::Auto).is_err());
    }

    #[test]
    fn loose_punctuation_joins_the_neighbouring_word() {
        assert_eq!(
            merge_loose_punctuation(strings(&[
                "Tu", "viens", "?", "Oui", "!", "«", "Enfin", "»", ",", "dit-elle", "."
            ])),
            strings(&["Tu", "viens ?", "Oui !", "« Enfin » ,", "dit-elle ."])
        );
        assert_eq!(
            merge_loose_punctuation(strings(&["¿", "Vienes", "?", "(", "“", "claro", "”", ")"])),
            strings(&["¿ Vienes ?", "( “ claro ” )"])
        );
        // Sem palavra antes, o sinal vai para a seguinte; sem palavra depois, para a anterior.
        assert_eq!(
            merge_loose_punctuation(strings(&["...", "alors", "—"])),
            strings(&["... alors —"])
        );
        assert_eq!(
            merge_loose_punctuation(strings(&["l'aube", "c'est-à-dire", "8h"])),
            strings(&["l'aube", "c'est-à-dire", "8h"])
        );
        assert_eq!(
            merge_loose_punctuation(strings(&["?", "!"])),
            strings(&["? !"])
        );
        assert!(merge_loose_punctuation(Vec::new()).is_empty());
    }

    #[test]
    fn punctuation_is_needed_when_almost_no_word_ends_a_sentence() {
        let plain: Vec<TimedWord> = (0..80)
            .map(|i| word("mot", i * 400, i * 400 + 300))
            .collect();
        assert!(needs_punctuation(&plain));
        let mut one_end = (0..80)
            .map(|i| word("mot", i * 400, i * 400 + 300))
            .collect::<Vec<_>>();
        one_end[79].text = "fin.".to_string();
        assert!(needs_punctuation(&one_end));
        // Uma palavra em fim de frase a cada 40 já conta como texto pontuado.
        one_end[30].text = "quoi ?".to_string();
        assert!(!needs_punctuation(&one_end));
        assert!(!needs_punctuation(&[]));
    }
}
