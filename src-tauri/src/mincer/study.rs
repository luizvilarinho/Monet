// Estudo de vídeo do Library: um item 'youtube_study' na fila do Mincer busca
// os detalhes e a legenda de um vídeo do YouTube pelo yt-dlp, pontua quando
// precisa e grava a transcrição com tempos em books/<id>.video.json. Sem
// legenda, e só por clique, o texto vem do áudio. A tabela `books` é do
// frontend: é ele que registra o livro quando o item fica pronto.
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use super::captions::{
    self, Chapter, TimedWord, Timing, Track, TrackChoice, TrackKind, VideoInfo,
};
use super::sidecar::{JobCtx, JobError};
use super::transcribe::{self, TimedTranscript};
use super::{
    db, item_dir, jobs, mincer_root, non_empty, punctuate, require_key, youtube, ytdlp,
    MincerItem, EVENT_CHANGED,
};
use crate::documents::now_ms;

pub(crate) const KIND: &str = "youtube_study";
const FILE_VERSION: u32 = 1;
const INITIAL_TITLE: &str = "YouTube video";
const NO_SPEECH: &str = "No speech was found in the audio of this video.";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
enum StudyMode {
    #[default]
    Captions,
    // Transcrição do áudio, só por clique na linha do item.
    Audio,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
enum StudyOutcome {
    // O arquivo da transcrição existe.
    Ready,
    NoCaptions,
    // Só há legenda do autor, e nenhuma é da língua falada (ou não se sabe qual é).
    OtherLanguage,
    // Mais de uma faixa `-orig`, sem saber qual é a do áudio original.
    ChooseLanguage,
    Live,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StudyRequest {
    mode: StudyMode,
    // Chave da faixa que o usuário escolheu na linha do item.
    caption_lang: Option<String>,
    punctuation_model: Option<String>,
    // Tempo inicial do link, para a posição de retomada.
    start_sec: f64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VideoMeta {
    video_id: String,
    title: String,
    channel: String,
    duration_sec: u64,
    // Língua original quando se sabe, senão "".
    language: String,
    embeddable: bool,
    chapters: Vec<Chapter>,
}

// Coluna `study` de mincer_items.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StudyState {
    request: StudyRequest,
    // Vazio até a etapa de detalhes terminar.
    video: Option<VideoMeta>,
    // Vazio enquanto prepara ou em erro.
    outcome: Option<StudyOutcome>,
    // Faixas oferecidas ao usuário em `other_language` e `choose_language`.
    languages: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum SourceKind {
    Author,
    Auto,
    Audio,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum Punctuation {
    // O texto já veio pontuado.
    Original,
    Ai,
    // Sem pontuação, e sem chave ou sem modelo para o passe.
    #[serde(rename = "none")]
    Missing,
    // O passe foi descartado.
    Failed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoSource {
    kind: SourceKind,
    timing: Timing,
    punctuation: Punctuation,
    punctuation_note: Option<String>,
    // Vazio na transcrição do áudio.
    caption_lang: Option<String>,
    // Modelo do passe de pontuação, ou o da transcrição do áudio.
    model: Option<String>,
    fetched_at: i64,
}

// Arquivo books/<id>.video.json, lido pelo frontend. As frases e os parágrafos
// são calculados ao abrir, a partir das palavras.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoFile {
    version: u32,
    video_id: String,
    title: String,
    channel: String,
    duration_sec: u64,
    language: String,
    embeddable: bool,
    // Mais de uma faixa de áudio: o player pode tocar uma dublagem.
    dubbed: bool,
    chapters: Vec<Chapter>,
    source: VideoSource,
    // [texto, inícioMs, fimMs]
    words: Vec<(String, u64, u64)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStudyStartInput {
    url: String,
    start_sec: f64,
    punctuation_model: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStudyRetryRequest {
    mode: StudyMode,
    caption_lang: Option<String>,
    punctuation_model: Option<String>,
    // Só o modo `audio` usa.
    transcription_model: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoStudyItemRequest {
    mode: StudyMode,
    caption_lang: Option<String>,
    start_sec: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStudyItem {
    id: String,
    title: String,
    url: String,
    status: String,
    stage: Option<String>,
    progress_current: i64,
    progress_total: i64,
    error: Option<String>,
    created_at: i64,
    request: VideoStudyItemRequest,
    video: Option<VideoMeta>,
    outcome: Option<StudyOutcome>,
    languages: Vec<String>,
    // Caminho de books/<id>.video.json, exista ou não.
    file_path: String,
}

// Ausente ou inválido vira o estado padrão.
fn parse_state(json: Option<&str>) -> StudyState {
    json.and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default()
}

fn load_state(app: &AppHandle, id: &str) -> Result<StudyState, String> {
    Ok(parse_state(db::get_study(app, id)?.as_deref()))
}

fn save_state(app: &AppHandle, id: &str, state: &StudyState) -> Result<(), String> {
    let json = serde_json::to_string(state)
        .map_err(|e| format!("Could not save the video details: {}", e))?;
    db::set_study(app, id, &json)
}

fn video_file_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(crate::books::books_dir(app)?.join(format!("{}.video.json", id)))
}

// Escrita atômica: o frontend nunca lê um arquivo pela metade.
fn write_video_file(app: &AppHandle, id: &str, file: &VideoFile) -> Result<(), String> {
    let path = video_file_path(app, id)?;
    let tmp = path.with_extension("json.tmp");
    let json =
        serde_json::to_vec(file).map_err(|e| format!("Could not save the transcript: {}", e))?;
    if let Err(e) = fs::write(&tmp, json).and_then(|_| fs::rename(&tmp, &path)) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not save the transcript: {}", e));
    }
    Ok(())
}

fn video_meta(info: &VideoInfo, language: String) -> VideoMeta {
    VideoMeta {
        video_id: info.video_id.clone(),
        title: info.title.clone(),
        channel: info.channel.clone(),
        duration_sec: info.duration_sec,
        language,
        embeddable: info.embeddable,
        chapters: info.chapters.clone(),
    }
}

fn word_tuples(words: Vec<TimedWord>) -> Vec<(String, u64, u64)> {
    words
        .into_iter()
        .map(|w| (w.text, w.start_ms, w.end_ms))
        .collect()
}

fn video_file(
    info: &VideoInfo,
    track: Track,
    words: Vec<TimedWord>,
    punctuation: Punctuation,
    punctuation_note: Option<String>,
    model: Option<String>,
) -> VideoFile {
    VideoFile {
        version: FILE_VERSION,
        video_id: info.video_id.clone(),
        title: info.title.clone(),
        channel: info.channel.clone(),
        duration_sec: info.duration_sec,
        language: track.language,
        embeddable: info.embeddable,
        dubbed: info.orig_langs.len() > 1,
        chapters: info.chapters.clone(),
        source: VideoSource {
            kind: match track.kind {
                TrackKind::Author => SourceKind::Author,
                TrackKind::Auto => SourceKind::Auto,
            },
            timing: match track.kind {
                TrackKind::Author => Timing::Block,
                TrackKind::Auto => Timing::Word,
            },
            punctuation,
            punctuation_note,
            caption_lang: Some(track.key),
            model,
            fetched_at: now_ms(),
        },
        words: word_tuples(words),
    }
}

// Arquivo da transcrição do áudio, com os detalhes que o item já guardou.
fn audio_file(meta: &VideoMeta, transcript: TimedTranscript, model: String) -> VideoFile {
    VideoFile {
        version: FILE_VERSION,
        video_id: meta.video_id.clone(),
        title: meta.title.clone(),
        channel: meta.channel.clone(),
        duration_sec: meta.duration_sec,
        language: meta.language.clone(),
        embeddable: meta.embeddable,
        // O áudio só é oferecido a um vídeo sem legenda, e o dublado tem a automática.
        dubbed: false,
        chapters: meta.chapters.clone(),
        source: VideoSource {
            kind: SourceKind::Audio,
            timing: transcript.timing,
            punctuation: Punctuation::Original,
            punctuation_note: None,
            caption_lang: None,
            model: Some(model),
            fetched_at: now_ms(),
        },
        words: word_tuples(transcript.words),
    }
}

// Grava o desfecho do job. Fora o `ready`, o item termina sem arquivo, à espera
// de uma escolha do usuário na linha dele.
fn finish(
    ctx: &JobCtx,
    state: &mut StudyState,
    outcome: StudyOutcome,
    languages: Vec<String>,
) -> Result<(), JobError> {
    state.outcome = Some(outcome);
    state.languages = languages;
    save_state(&ctx.app, &ctx.item_id, state)?;
    Ok(())
}

// Só as faixas que o `video_study_retry` aceita viram botão na linha do item.
fn usable_tracks(keys: Vec<String>) -> Vec<String> {
    keys.into_iter()
        .filter(|key| captions::valid_track_key(key))
        .collect()
}

// Num fim sem sucesso (erro, Cancel, app fechado) a pasta do item fica só com o
// texto com tempo de cada pedaço (chunk_NNN.words.json), que a nova tentativa
// reaproveita: o áudio baixado, o convertido e os pedaços em MP3 saem, porque o
// áudio nunca é guardado. Diz se tudo o que devia sair saiu.
pub(crate) fn discard_audio(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return true;
    };
    let mut removed_all = true;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("chunk_") && name.ends_with(".words.json") {
            continue;
        }
        let path = entry.path();
        let removed = if path.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
        if removed.is_err() {
            removed_all = false;
        }
    }
    // A pasta vazia também sai.
    let _ = fs::remove_dir(dir);
    removed_all
}

// Logo depois do Cancel o processo morto ainda pode estar soltando um arquivo:
// mais duas tentativas, com uma espera curta. O que sobrar sai no próximo boot.
pub(crate) async fn discard_item_audio(app: &AppHandle, id: &str) {
    let Ok(root) = mincer_root(app) else {
        return;
    };
    let dir = root.join(id);
    for _ in 0..3 {
        let dir = dir.clone();
        let done = tokio::task::spawn_blocking(move || discard_audio(&dir))
            .await
            .unwrap_or(false);
        if done {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
}

// Detalhes do vídeo, com o título já gravado no item.
async fn fetch_details(ctx: &JobCtx, yt_dlp: &Path, url: &str) -> Result<VideoInfo, JobError> {
    ctx.progress("video_info", 0, 0);
    let info = captions::fetch_info(ctx, yt_dlp, url, false).await?;
    if !info.title.is_empty() {
        db::set_title(&ctx.app, &ctx.item_id, &info.title)?;
    }
    Ok(info)
}

pub(crate) async fn run(ctx: &JobCtx, item: &MincerItem) -> Result<(), JobError> {
    let app = &ctx.app;
    let id = &ctx.item_id;
    let url = item.source.as_deref().unwrap_or_default();
    let mut state = load_state(app, id)?;
    state.outcome = None;
    state.languages.clear();
    let yt_dlp = ytdlp::resolve(app)?;
    if state.request.mode == StudyMode::Audio {
        return run_audio(ctx, item, &yt_dlp, url, state).await;
    }

    let info = fetch_details(ctx, &yt_dlp, url).await?;
    if info.is_live {
        state.video = Some(video_meta(&info, String::new()));
        return finish(ctx, &mut state, StudyOutcome::Live, Vec::new());
    }

    let forced = state.request.caption_lang.clone();
    let mut original_audio = info.original_audio.clone();
    if original_audio.is_none() && forced.is_none() && info.orig_langs.len() > 1 {
        // Vídeo dublado: os clientes padrão do yt-dlp marcam o áudio original.
        // Se esta leitura falhar, o usuário escolhe a língua na linha do item.
        match captions::fetch_info(ctx, &yt_dlp, url, true).await {
            Ok(default_info) => original_audio = default_info.original_audio,
            Err(JobError::Cancelled) => return Err(JobError::Cancelled),
            Err(JobError::Failed(_)) => {}
        }
    }

    let choice = captions::choose_track(&info, forced.as_deref(), original_audio.as_deref());
    let language = match &choice {
        TrackChoice::Use(track) => track.language.clone(),
        _ => captions::spoken_language(&info, original_audio.as_deref()).unwrap_or_default(),
    };
    state.video = Some(video_meta(&info, language));
    let track = match choice {
        TrackChoice::Use(track) => track,
        TrackChoice::None => return finish(ctx, &mut state, StudyOutcome::NoCaptions, Vec::new()),
        TrackChoice::OtherLanguages(keys) => {
            let keys = usable_tracks(keys);
            let outcome = if keys.is_empty() {
                StudyOutcome::NoCaptions
            } else {
                StudyOutcome::OtherLanguage
            };
            return finish(ctx, &mut state, outcome, keys);
        }
        TrackChoice::ChooseLanguage(keys) => {
            return finish(ctx, &mut state, StudyOutcome::ChooseLanguage, usable_tracks(keys))
        }
    };
    save_state(app, id, &state)?;
    // O título e os detalhes já estão no item: a linha do Library relê agora,
    // sem esperar o fim do job.
    let _ = app.emit(EVENT_CHANGED, ());

    ctx.progress("captions", 0, 0);
    let dir = item_dir(app, id)?;
    let json = captions::download_captions(ctx, &yt_dlp, url, &track, &dir).await?;
    let mut words = captions::parse_json3(&json, track.kind)
        .map_err(|e| JobError::Failed(e).context("Could not get the captions"))?;
    if words.is_empty() {
        return finish(ctx, &mut state, StudyOutcome::NoCaptions, Vec::new());
    }

    let mut punctuation = Punctuation::Original;
    let mut punctuation_note = None;
    let mut model = None;
    if track.kind == TrackKind::Auto && captions::needs_punctuation(&words) {
        let key = crate::read_key(app, "openrouter_key");
        punctuation = match (key, non_empty(&state.request.punctuation_model)) {
            (Some(key), Some(wanted)) => {
                match punctuate::punctuate(ctx, &key, wanted, &track.language, &mut words).await? {
                    Ok(()) => {
                        model = Some(wanted.to_string());
                        Punctuation::Ai
                    }
                    Err(reason) => {
                        punctuation_note = Some(reason);
                        Punctuation::Failed
                    }
                }
            }
            _ => Punctuation::Missing,
        };
    }

    let file = video_file(&info, track, words, punctuation, punctuation_note, model);
    write_video_file(app, id, &file)?;
    finish(ctx, &mut state, StudyOutcome::Ready, Vec::new())
}

// Modo `audio`: baixa o áudio e o transcreve com tempo. O áudio e os pedaços
// ficam na pasta do item, que some quando o job termina; num fim sem sucesso,
// só o texto dos pedaços fica (`discard_audio`).
async fn run_audio(
    ctx: &JobCtx,
    item: &MincerItem,
    yt_dlp: &Path,
    url: &str,
    mut state: StudyState,
) -> Result<(), JobError> {
    let app = &ctx.app;
    let id = &ctx.item_id;
    let model = jobs::transcription_model(item)?;
    let key = jobs::openrouter_key(app)?;
    let meta = match state.video.take() {
        Some(meta) => meta,
        // O item parou antes de os detalhes chegarem.
        None => {
            let info = fetch_details(ctx, yt_dlp, url).await?;
            if info.is_live {
                state.video = Some(video_meta(&info, String::new()));
                return finish(ctx, &mut state, StudyOutcome::Live, Vec::new());
            }
            let language = captions::spoken_language(&info, info.original_audio.as_deref());
            video_meta(&info, language.unwrap_or_default())
        }
    };

    let dir = item_dir(app, id)?;
    let audio = youtube::download_audio(ctx, yt_dlp, url, &dir).await?;
    let transcript =
        transcribe::transcribe_media_timed(ctx, Some(&audio), &dir, &model, &key).await?;
    if transcript.words.is_empty() {
        return Err(JobError::Failed(NO_SPEECH.into()));
    }
    let file = audio_file(&meta, transcript, model);
    state.video = Some(meta);
    write_video_file(app, id, &file)?;
    finish(ctx, &mut state, StudyOutcome::Ready, Vec::new())
}

// Título e corpo do toast de um item terminado (`error` é a frase da falha).
pub(crate) fn toast_text(
    app: &AppHandle,
    id: &str,
    title: &str,
    error: Option<&str>,
) -> (String, String) {
    match error {
        Some(sentence) => (
            format!("Couldn't add the video: {}", title),
            sentence.to_string(),
        ),
        None => outcome_toast(
            title,
            load_state(app, id).ok().and_then(|state| state.outcome),
        ),
    }
}

fn outcome_toast(title: &str, outcome: Option<StudyOutcome>) -> (String, String) {
    let (heading, body) = match outcome {
        Some(
            StudyOutcome::NoCaptions | StudyOutcome::OtherLanguage | StudyOutcome::ChooseLanguage,
        ) => (
            "Your choice is needed",
            "Open the Library to choose what to do.",
        ),
        Some(StudyOutcome::Live) => ("Can't add", "Live streams can't be added."),
        Some(StudyOutcome::Ready) | None => ("Ready to study", "Open it in the Library."),
    };
    (format!("{}: {}", heading, title), body.to_string())
}

#[tauri::command]
pub async fn video_study_start(
    app: AppHandle,
    input: VideoStudyStartInput,
) -> Result<String, String> {
    let url = input.url.trim();
    youtube::validate_youtube_url(url)?;
    let state = StudyState {
        request: StudyRequest {
            mode: StudyMode::Captions,
            caption_lang: None,
            punctuation_model: non_empty(&input.punctuation_model).map(str::to_string),
            start_sec: input.start_sec.max(0.0),
        },
        ..StudyState::default()
    };
    let json = serde_json::to_string(&state).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    db::insert_study_queued(&app, &id, INITIAL_TITLE, url, &json)?;
    jobs::start_next(&app);
    Ok(id)
}

#[tauri::command]
pub async fn video_study_list(app: AppHandle) -> Result<Vec<VideoStudyItem>, String> {
    db::list_study_items(&app)?
        .into_iter()
        .map(|row| {
            let state = parse_state(row.study.as_deref());
            Ok(VideoStudyItem {
                file_path: video_file_path(&app, &row.id)?
                    .to_string_lossy()
                    .to_string(),
                id: row.id,
                title: row.title,
                url: row.source.unwrap_or_default(),
                status: row.status,
                stage: row.stage,
                progress_current: row.progress_current,
                progress_total: row.progress_total,
                error: row.error,
                created_at: row.created_at,
                request: VideoStudyItemRequest {
                    mode: state.request.mode,
                    caption_lang: state.request.caption_lang,
                    start_sec: state.request.start_sec,
                },
                video: state.video,
                outcome: state.outcome,
                languages: state.languages,
            })
        })
        .collect()
}

// Refaz um item parado: com outra faixa de legenda ("Use English captions"),
// pelo áudio ("Transcribe audio"), ou de novo com o mesmo pedido. O tempo
// inicial do link é mantido.
#[tauri::command]
pub async fn video_study_retry(
    app: AppHandle,
    id: String,
    request: VideoStudyRetryRequest,
) -> Result<(), String> {
    let item = db::get_item(&app, &id)?
        .filter(|item| item.kind == KIND)
        .ok_or_else(|| "Item not found.".to_string())?;
    if !matches!(
        item.status.as_str(),
        "done" | "error" | "cancelled" | "interrupted"
    ) {
        return Err("This item can't be retried.".to_string());
    }
    if request
        .caption_lang
        .as_deref()
        .is_some_and(|key| !captions::valid_track_key(key))
    {
        return Err("This caption track can't be used.".to_string());
    }
    let transcription_model = match request.mode {
        StudyMode::Captions => None,
        StudyMode::Audio => {
            let model = non_empty(&request.transcription_model)
                .ok_or_else(|| "Choose a transcription model in Settings.".to_string())?;
            require_key(&app)?;
            Some(model)
        }
    };
    let mut state = load_state(&app, &id)?;
    state.request = StudyRequest {
        mode: request.mode,
        caption_lang: request.caption_lang,
        punctuation_model: non_empty(&request.punctuation_model).map(str::to_string),
        start_sec: state.request.start_sec,
    };
    state.outcome = None;
    state.languages.clear();
    save_state(&app, &id, &state)?;
    if transcription_model.is_some() {
        db::set_models(&app, &id, transcription_model, None)?;
    }
    jobs::enqueue_and_start(&app, &id, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(orig_langs: &[&str]) -> VideoInfo {
        VideoInfo {
            video_id: "EXAMPLEID01".to_string(),
            title: "Le pain du matin, pas à pas".to_string(),
            channel: "Atelier Ardoise".to_string(),
            duration_sec: 162,
            language_hint: "fr".to_string(),
            is_live: false,
            embeddable: true,
            chapters: vec![Chapter {
                start_sec: 60,
                title: "Le levain".to_string(),
            }],
            author_langs: Vec::new(),
            orig_langs: orig_langs.iter().map(|s| s.to_string()).collect(),
            original_audio: None,
        }
    }

    fn track(key: &str, kind: TrackKind) -> Track {
        Track {
            key: key.to_string(),
            kind,
            language: "fr".to_string(),
        }
    }

    fn words() -> Vec<TimedWord> {
        vec![
            TimedWord {
                text: "Bonjour".to_string(),
                start_ms: 4000,
                end_ms: 4350,
            },
            TimedWord {
                text: "à".to_string(),
                start_ms: 4350,
                end_ms: 4480,
            },
            TimedWord {
                text: "tous !".to_string(),
                start_ms: 4480,
                end_ms: 4900,
            },
        ]
    }

    #[test]
    fn study_state_round_trips_with_the_contract_keys() {
        let json = r#"{
            "request": {
                "mode": "captions",
                "captionLang": "fr-orig",
                "punctuationModel": "openai/gpt-4.1-mini",
                "startSec": 90.0
            },
            "video": {
                "videoId": "EXAMPLEID01",
                "title": "Le pain du matin",
                "channel": "Atelier Ardoise",
                "durationSec": 162,
                "language": "fr",
                "embeddable": true,
                "chapters": [{ "startSec": 0, "title": "Avant l'aube" }]
            },
            "outcome": "choose_language",
            "languages": ["en-US-orig", "fr-orig"]
        }"#;
        let state = parse_state(Some(json));
        assert_eq!(state.request.mode, StudyMode::Captions);
        assert_eq!(state.request.caption_lang.as_deref(), Some("fr-orig"));
        assert_eq!(state.request.start_sec, 90.0);
        assert_eq!(state.outcome, Some(StudyOutcome::ChooseLanguage));
        assert_eq!(state.languages, vec!["en-US-orig", "fr-orig"]);
        let written = serde_json::to_value(&state).unwrap();
        assert_eq!(
            written,
            serde_json::from_str::<serde_json::Value>(json).unwrap()
        );
    }

    #[test]
    fn a_new_item_starts_with_an_empty_state() {
        let json = serde_json::to_value(StudyState::default()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "request": { "mode": "captions", "captionLang": null, "punctuationModel": null, "startSec": 0.0 },
                "video": null,
                "outcome": null,
                "languages": []
            })
        );
    }

    #[test]
    fn missing_or_broken_state_becomes_the_default() {
        for json in [
            None,
            Some(""),
            Some("not json"),
            Some(r#"{"request":{"mode":"video"}}"#),
        ] {
            let state = parse_state(json);
            assert_eq!(state.request.mode, StudyMode::Captions);
            assert_eq!(state.request.start_sec, 0.0);
            assert!(state.video.is_none());
            assert_eq!(state.outcome, None);
            assert!(state.languages.is_empty());
        }
    }

    #[test]
    fn outcomes_use_the_contract_names() {
        let names: Vec<String> = [
            StudyOutcome::Ready,
            StudyOutcome::NoCaptions,
            StudyOutcome::OtherLanguage,
            StudyOutcome::ChooseLanguage,
            StudyOutcome::Live,
        ]
        .iter()
        .map(|outcome| {
            serde_json::to_value(outcome)
                .unwrap()
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
        assert_eq!(
            names,
            vec![
                "ready",
                "no_captions",
                "other_language",
                "choose_language",
                "live"
            ]
        );
    }

    #[test]
    fn video_file_has_the_contract_keys() {
        let file = video_file(
            &info(&["fr-orig"]),
            track("fr-orig", TrackKind::Auto),
            words(),
            Punctuation::Ai,
            None,
            Some("openai/gpt-4.1-mini".to_string()),
        );
        let mut json = serde_json::to_value(&file).unwrap();
        assert!(json["source"]["fetchedAt"].as_i64().unwrap() > 0);
        json["source"]["fetchedAt"] = serde_json::json!(0);
        assert_eq!(
            json,
            serde_json::json!({
                "version": 1,
                "videoId": "EXAMPLEID01",
                "title": "Le pain du matin, pas à pas",
                "channel": "Atelier Ardoise",
                "durationSec": 162,
                "language": "fr",
                "embeddable": true,
                "dubbed": false,
                "chapters": [{ "startSec": 60, "title": "Le levain" }],
                "source": {
                    "kind": "auto",
                    "timing": "word",
                    "punctuation": "ai",
                    "punctuationNote": null,
                    "captionLang": "fr-orig",
                    "model": "openai/gpt-4.1-mini",
                    "fetchedAt": 0
                },
                "words": [["Bonjour", 4000, 4350], ["à", 4350, 4480], ["tous !", 4480, 4900]]
            })
        );
    }

    #[test]
    fn video_file_says_where_the_text_came_from() {
        let author = video_file(
            &info(&[]),
            track("fr", TrackKind::Author),
            words(),
            Punctuation::Original,
            None,
            None,
        );
        let json = serde_json::to_value(&author).unwrap();
        assert_eq!(json["source"]["kind"], "author");
        assert_eq!(json["source"]["timing"], "block");
        assert_eq!(json["source"]["punctuation"], "original");
        assert_eq!(json["source"]["model"], serde_json::Value::Null);
        assert_eq!(json["dubbed"], false);

        let failed = video_file(
            &info(&["en-US-orig", "fr-orig"]),
            track("fr-orig", TrackKind::Auto),
            words(),
            Punctuation::Failed,
            Some("The model changed too many words.".to_string()),
            None,
        );
        let json = serde_json::to_value(&failed).unwrap();
        assert_eq!(json["source"]["punctuation"], "failed");
        assert_eq!(
            json["source"]["punctuationNote"],
            "The model changed too many words."
        );
        // Duas faixas `-orig`: o vídeo tem dublagem automática.
        assert_eq!(json["dubbed"], true);

        let plain = video_file(
            &info(&["fr-orig"]),
            track("fr-orig", TrackKind::Auto),
            words(),
            Punctuation::Missing,
            None,
            None,
        );
        assert_eq!(
            serde_json::to_value(&plain).unwrap()["source"]["punctuation"],
            "none"
        );
    }

    #[test]
    fn retry_request_reads_the_mode_and_its_model() {
        let request: VideoStudyRetryRequest = serde_json::from_str(
            r#"{"mode":"captions","captionLang":"en","punctuationModel":null,"transcriptionModel":null}"#,
        )
        .unwrap();
        assert_eq!(request.mode, StudyMode::Captions);
        assert_eq!(request.caption_lang.as_deref(), Some("en"));
        assert_eq!(request.transcription_model, None);

        let request: VideoStudyRetryRequest = serde_json::from_str(
            r#"{"mode":"audio","captionLang":null,"punctuationModel":null,"transcriptionModel":"example/speech-to-text"}"#,
        )
        .unwrap();
        assert_eq!(request.mode, StudyMode::Audio);
        assert_eq!(
            request.transcription_model.as_deref(),
            Some("example/speech-to-text")
        );

        assert!(serde_json::from_str::<VideoStudyRetryRequest>(
            r#"{"mode":"video","captionLang":null}"#
        )
        .is_err());
    }

    #[test]
    fn audio_mode_round_trips_in_the_state() {
        let state = StudyState {
            request: StudyRequest {
                mode: StudyMode::Audio,
                ..StudyRequest::default()
            },
            ..StudyState::default()
        };
        let json = serde_json::to_string(&state).unwrap();
        assert!(json.contains(r#""mode":"audio""#), "{json}");
        assert_eq!(parse_state(Some(&json)).request.mode, StudyMode::Audio);
    }

    #[test]
    fn audio_file_has_the_contract_keys() {
        let meta = video_meta(&info(&[]), String::new());
        let transcript = TimedTranscript {
            words: words(),
            timing: Timing::Block,
        };
        let file = audio_file(&meta, transcript, "example/speech-to-text".to_string());
        let mut json = serde_json::to_value(&file).unwrap();
        assert!(json["source"]["fetchedAt"].as_i64().unwrap() > 0);
        json["source"]["fetchedAt"] = serde_json::json!(0);
        assert_eq!(
            json,
            serde_json::json!({
                "version": 1,
                "videoId": "EXAMPLEID01",
                "title": "Le pain du matin, pas à pas",
                "channel": "Atelier Ardoise",
                "durationSec": 162,
                // Não se soube a língua: o registro a detecta pelo texto.
                "language": "",
                "embeddable": true,
                "dubbed": false,
                "chapters": [{ "startSec": 60, "title": "Le levain" }],
                "source": {
                    "kind": "audio",
                    "timing": "block",
                    "punctuation": "original",
                    "punctuationNote": null,
                    "captionLang": null,
                    "model": "example/speech-to-text",
                    "fetchedAt": 0
                },
                "words": [["Bonjour", 4000, 4350], ["à", 4350, 4480], ["tous !", 4480, 4900]]
            })
        );
    }

    #[test]
    fn a_failed_item_keeps_only_the_timed_text_of_its_chunks() {
        let dir = std::env::temp_dir().join(format!("monet-study-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("leftover")).unwrap();
        for name in [
            "yt_audio.webm",
            "yt_audio.webm.part",
            "yt_audio.done",
            "audio.mp3",
            "audio.tmp.mp3",
            "chunk_000.mp3",
            "chunk_001.mp3",
            "chunks.done",
            "chunk_000.words.json",
            "captions.fr.json3",
            "leftover/file.bin",
        ] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        assert!(discard_audio(&dir));
        let left: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        fs::remove_file(dir.join("chunk_000.words.json")).unwrap();
        // Sem nada a guardar, a pasta também sai.
        assert!(discard_audio(&dir));
        let gone = !dir.exists();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(left, vec!["chunk_000.words.json"]);
        assert!(gone);
        // Pasta que não existe: nada a fazer.
        assert!(discard_audio(&dir));
    }

    #[test]
    fn only_track_keys_that_retry_accepts_are_offered() {
        assert_eq!(
            usable_tracks(vec![
                "en".to_string(),
                "pt-BR".to_string(),
                "en; rm".to_string(),
                "x".to_string(),
                "de-DE-orig".to_string(),
            ]),
            vec!["en", "pt-BR", "de-DE-orig"]
        );
    }

    #[test]
    fn toast_text_follows_the_outcome() {
        let text = |outcome| outcome_toast("Le pain du matin", outcome);
        assert_eq!(
            text(Some(StudyOutcome::Ready)),
            (
                "Ready to study: Le pain du matin".to_string(),
                "Open it in the Library.".to_string()
            )
        );
        for outcome in [
            StudyOutcome::NoCaptions,
            StudyOutcome::OtherLanguage,
            StudyOutcome::ChooseLanguage,
        ] {
            assert_eq!(
                text(Some(outcome)),
                (
                    "Your choice is needed: Le pain du matin".to_string(),
                    "Open the Library to choose what to do.".to_string()
                )
            );
        }
        assert_eq!(
            text(Some(StudyOutcome::Live)),
            (
                "Can't add: Le pain du matin".to_string(),
                "Live streams can't be added.".to_string()
            )
        );
    }
}
