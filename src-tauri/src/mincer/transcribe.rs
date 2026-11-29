// Transcrição em pedaços com cache por pedaço (porte do transcribe.rs do VOLP).
// Tudo fica na pasta do item, então a retomada sobrevive a fechar o app.
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;

use super::captions::{self, TimedWord, Timing};
use super::punctuate::{apply_punctuation, MIN_ALIGNED_PERCENT};
use super::sidecar::{self, JobCtx, JobError};
use super::{api_error, network_error, MincerModel};

// 18 MB no MP3 → ~24 MB em base64, dentro do limite do gateway.
const CHUNK_SIZE_LIMIT: u64 = 18 * 1024 * 1024;
// Duração de cada pedaço quando o áudio é dividido.
const SEGMENT_SECS: u64 = 1200;
const MAX_ATTEMPTS: u32 = 3;
const TRANSCRIBE_URL: &str = "https://openrouter.ai/api/v1/audio/transcriptions";
const NO_TIMESTAMPS: &str = "This transcription model didn't return timestamps, so the text can't follow the video. Choose another model in Settings › Mincer, then try again.";
const TIMESTAMPS_REJECTED: &str = "The transcription model rejected the request for timestamps. Choose another model in Settings › Mincer, then try again.";
// Acima disto o valor do catálogo não é um preço por segundo de áudio.
const MAX_PRICE_PER_SECOND: f64 = 0.001;

// Timeout longo: um pedaço de 20 min pode demorar. O documents::http_client()
// tem 60 s, curto demais aqui.
pub(crate) fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(600))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

enum TranscribeError {
    Transient(String),
    Permanent(String),
    Cancelled,
}

fn chunk_path(dir: &Path, index: usize, ext: &str) -> PathBuf {
    dir.join(format!("chunk_{:03}.{}", index, ext))
}

// Pedaços de um corte anterior. O texto com tempo (`.words.json`) fica: o estudo
// de vídeo apaga o áudio num fim sem sucesso, e a nova tentativa baixa e corta o
// mesmo áudio nos mesmos pedaços de SEGMENT_SECS.
fn remove_chunk_files(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("chunk_")
                && [".mp3", ".txt"].iter().any(|ext| name.ends_with(ext))
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

// Pedaços em sequência a partir do 000 (vale o .mp3 ou o cache .txt).
fn count_chunks(dir: &Path) -> usize {
    let mut i = 0;
    while chunk_path(dir, i, "mp3").exists() || chunk_path(dir, i, "txt").exists() {
        i += 1;
    }
    i
}

async fn prepare_chunks(ctx: &JobCtx, input: Option<&Path>, dir: &Path) -> Result<(), JobError> {
    let ffmpeg = sidecar::resolve("ffmpeg")?;
    let audio = dir.join("audio.mp3");
    let done_marker = dir.join("chunks.done");
    // O audio.mp3 só some depois que os pedaços ficam prontos: se ele não existe
    // e há pedaços, o app fechou entre o split e o marcador.
    if !audio.exists() && count_chunks(dir) > 0 {
        fs::write(&done_marker, b"").map_err(|e| format!("Could not save progress: {}", e))?;
        return Ok(());
    }
    if !audio.exists() {
        let input = input.ok_or_else(|| JobError::Failed("The source audio is missing.".into()))?;
        ctx.progress("extracting", 0, 0);
        let tmp = dir.join("audio.tmp.mp3");
        let mut cmd = sidecar::command(&ffmpeg);
        cmd.arg("-i")
            .arg(input)
            .args(["-vn", "-ar", "16000", "-ac", "1", "-b:a", "64k"])
            .arg(&tmp)
            .arg("-y");
        sidecar::run(ctx, cmd)
            .await
            .map_err(|e| e.context("ffmpeg could not extract the audio"))?;
        fs::rename(&tmp, &audio).map_err(|e| format!("Could not save the audio: {}", e))?;
    }

    ctx.progress("splitting", 0, 0);
    remove_chunk_files(dir);
    let size = fs::metadata(&audio).map(|m| m.len()).unwrap_or(0);
    if size <= CHUNK_SIZE_LIMIT {
        fs::rename(&audio, chunk_path(dir, 0, "mp3"))
            .map_err(|e| format!("Could not save the audio: {}", e))?;
    } else {
        let mut cmd = sidecar::command(&ffmpeg);
        cmd.arg("-i")
            .arg(&audio)
            .args(["-f", "segment", "-segment_time"])
            .arg(SEGMENT_SECS.to_string())
            .args(["-c:a", "libmp3lame", "-b:a", "64k"])
            .arg(dir.join("chunk_%03d.mp3"))
            .arg("-y");
        sidecar::run(ctx, cmd)
            .await
            .map_err(|e| e.context("ffmpeg could not split the audio"))?;
        let _ = fs::remove_file(&audio);
        if count_chunks(dir) == 0 {
            return Err(JobError::Failed("ffmpeg produced no audio chunks".into()));
        }
    }
    fs::write(&done_marker, b"").map_err(|e| format!("Could not save progress: {}", e))?;
    Ok(())
}

pub(crate) async fn transcribe_media(
    ctx: &JobCtx,
    input: Option<&Path>,
    dir: &Path,
    model: &str,
    key: &str,
) -> Result<String, JobError> {
    if !dir.join("chunks.done").exists() {
        prepare_chunks(ctx, input, dir).await?;
    }

    let total = count_chunks(dir);
    if total == 0 {
        return Err(JobError::Failed("The audio chunks are missing.".into()));
    }

    let mut texts = Vec::with_capacity(total);
    for i in 0..total {
        if ctx.is_cancelled() {
            return Err(JobError::Cancelled);
        }
        let cache = chunk_path(dir, i, "txt");
        if let Ok(text) = fs::read_to_string(&cache) {
            texts.push(text);
            continue;
        }
        ctx.progress("transcribing", i as i64, total as i64);
        let response: TextResponse =
            transcribe_with_retry(ctx, &chunk_path(dir, i, "mp3"), model, key, false).await?;
        fs::write(&cache, &response.text).map_err(|e| format!("Could not save progress: {}", e))?;
        texts.push(response.text);
    }
    ctx.progress("transcribing", total as i64, total as i64);
    Ok(texts.join("\n\n"))
}

pub(crate) struct TimedTranscript {
    pub(crate) words: Vec<TimedWord>,
    pub(crate) timing: Timing,
}

// Cache de um pedaço (chunk_NNN.words.json), com os tempos relativos a ele.
#[derive(Deserialize)]
struct ChunkCache {
    timing: Timing,
    // [texto, inícioMs, fimMs]
    words: Vec<(String, u64, u64)>,
}

fn read_chunk_cache(path: &Path) -> Option<(Vec<TimedWord>, Timing)> {
    let cache: ChunkCache = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    let words = cache
        .words
        .into_iter()
        .map(|(text, start_ms, end_ms)| TimedWord {
            text,
            start_ms,
            end_ms,
        })
        .collect();
    Some((words, cache.timing))
}

fn write_chunk_cache(path: &Path, words: &[TimedWord], timing: Timing) -> Result<(), String> {
    let words: Vec<(&str, u64, u64)> = words
        .iter()
        .map(|w| (w.text.as_str(), w.start_ms, w.end_ms))
        .collect();
    let json = serde_json::json!({ "timing": timing, "words": words });
    fs::write(path, json.to_string()).map_err(|e| format!("Could not save progress: {}", e))
}

// Itens de `words` (texto em `word`) ou de `segments` (texto em `text`) da
// resposta com tempo, de segundos para milissegundos. Lista ausente ou de
// outro tipo dá uma lista vazia; item sem texto, ou sem início em número, é
// ignorado; fim ausente ou antes do início vale o início.
fn timed_items(list: &serde_json::Value, text_key: &str) -> Vec<TimedWord> {
    let ms = |value: &serde_json::Value| {
        value
            .as_f64()
            .filter(|seconds| seconds.is_finite())
            .map(|seconds| (seconds.max(0.0) * 1000.0).round() as u64)
    };
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let text = item[text_key].as_str()?.trim();
            if text.is_empty() {
                return None;
            }
            let start_ms = ms(&item["start"])?;
            let end_ms = ms(&item["end"]).unwrap_or(start_ms).max(start_ms);
            Some(TimedWord {
                text: text.to_string(),
                start_ms,
                end_ms,
            })
        })
        .collect()
}

// Palavras com tempo de um pedaço, a partir do texto, das palavras e dos
// trechos que o modelo devolveu. As palavras costumam vir sem pontuação: a do
// texto volta para elas quando as duas listas conferem. Sem isso valem os
// trechos, com as palavras interpoladas dentro de cada um; sem trechos, as
// palavras como vieram. Texto sem nenhum tempo é erro: não dá para seguir o
// vídeo com ele.
fn chunk_words(
    text: &str,
    mut words: Vec<TimedWord>,
    segments: Vec<TimedWord>,
) -> Result<(Vec<TimedWord>, Timing), String> {
    captions::keep_in_order(&mut words);
    let mut words = captions::merge_loose_words(words);
    if !words.is_empty() {
        let original: Vec<String> = words.iter().map(|w| w.text.clone()).collect();
        let (punctuated, aligned) = apply_punctuation(&original, text);
        if aligned * 100 >= words.len() * MIN_ALIGNED_PERCENT {
            for (word, text) in words.iter_mut().zip(punctuated) {
                word.text = text;
            }
            return Ok((words, Timing::Word));
        }
    }

    let mut blocks: Vec<TimedWord> = segments
        .iter()
        .flat_map(|s| {
            captions::block_words(&s.text, s.start_ms, s.end_ms.saturating_sub(s.start_ms))
        })
        .collect();
    captions::keep_in_order(&mut blocks);
    let blocks = captions::merge_loose_words(blocks);
    if !blocks.is_empty() {
        return Ok((blocks, Timing::Block));
    }
    if !words.is_empty() {
        return Ok((words, Timing::Word));
    }
    // Pedaço sem fala: não há o que marcar no tempo.
    if text.trim().is_empty() {
        return Ok((Vec::new(), Timing::Word));
    }
    Err(NO_TIMESTAMPS.to_string())
}

// Onde o pedaço começa no áudio inteiro: o ffmpeg corta de SEGMENT_SECS em
// SEGMENT_SECS, e um áudio que não foi cortado é o pedaço zero.
fn chunk_offset_ms(index: usize) -> u64 {
    index as u64 * SEGMENT_SECS * 1000
}

// Junta os pedaços somando o deslocamento de cada um. O tempo do todo só é
// por palavra quando o de todos os pedaços é.
fn join_chunks(chunks: Vec<(Vec<TimedWord>, Timing)>) -> TimedTranscript {
    let mut words = Vec::new();
    let mut timing = Timing::Word;
    for (index, (chunk, chunk_timing)) in chunks.into_iter().enumerate() {
        if chunk_timing == Timing::Block {
            timing = Timing::Block;
        }
        let offset = chunk_offset_ms(index);
        words.extend(chunk.into_iter().map(|w| TimedWord {
            text: w.text,
            start_ms: w.start_ms.saturating_add(offset),
            end_ms: w.end_ms.saturating_add(offset),
        }));
    }
    captions::keep_in_order(&mut words);
    TimedTranscript { words, timing }
}

// Como transcribe_media, mas pede o tempo de cada palavra e de cada trecho
// (só o estudo de vídeo do Library usa: nem todo modelo aceita o pedido).
pub(crate) async fn transcribe_media_timed(
    ctx: &JobCtx,
    input: Option<&Path>,
    dir: &Path,
    model: &str,
    key: &str,
) -> Result<TimedTranscript, JobError> {
    if !dir.join("chunks.done").exists() {
        prepare_chunks(ctx, input, dir).await?;
    }

    let total = count_chunks(dir);
    if total == 0 {
        return Err(JobError::Failed("The audio chunks are missing.".into()));
    }

    let mut chunks = Vec::with_capacity(total);
    for i in 0..total {
        if ctx.is_cancelled() {
            return Err(JobError::Cancelled);
        }
        let cache = chunk_path(dir, i, "words.json");
        if let Some(chunk) = read_chunk_cache(&cache) {
            chunks.push(chunk);
            continue;
        }
        ctx.progress("transcribing", i as i64, total as i64);
        let response: TimedResponse =
            transcribe_with_retry(ctx, &chunk_path(dir, i, "mp3"), model, key, true).await?;
        // O alinhamento de um pedaço longo pesa: fora da worker async.
        let (words, timing) = tokio::task::spawn_blocking(move || {
            chunk_words(
                &response.text,
                timed_items(&response.words, "word"),
                timed_items(&response.segments, "text"),
            )
        })
        .await
        .map_err(|e| JobError::Failed(e.to_string()))??;
        // Um pedaço sem fala não vai para o cache: se nada for ouvido no áudio
        // inteiro, a nova tentativa (talvez com outro modelo) o transcreve de novo.
        if !words.is_empty() {
            write_chunk_cache(&cache, &words, timing)?;
        }
        chunks.push((words, timing));
    }
    ctx.progress("transcribing", total as i64, total as i64);
    Ok(join_chunks(chunks))
}

// Resposta do pedido sem tempo.
#[derive(Deserialize)]
struct TextResponse {
    text: String,
}

// Resposta do pedido com tempo (segundos). O formato de `words` e de
// `segments` varia com o modelo, e um dos dois, ou os dois, podem faltar:
// quem os lê é timed_items.
#[derive(Deserialize)]
struct TimedResponse {
    text: String,
    #[serde(default)]
    words: serde_json::Value,
    #[serde(default)]
    segments: serde_json::Value,
}

// HTTP 400 no pedido com tempo: o modelo não aceita o formato. O detalhe da
// API continua depois da linha em branco.
fn timestamps_rejected(api_message: &str) -> String {
    let detail = api_message.split_once("\n\n").map_or("", |(_, detail)| detail);
    format!("{}\n\n{}", TIMESTAMPS_REJECTED, detail)
}

// Com `timed`, o pedido leva o formato com o tempo por palavra e por trecho.
async fn transcribe_once<T: serde::de::DeserializeOwned>(
    ctx: &JobCtx,
    path: &Path,
    model: &str,
    key: &str,
    timed: bool,
) -> Result<T, TranscribeError> {
    // Até 18 MB: leitura e base64 fora da worker async.
    let owned = path.to_path_buf();
    let b64 = tokio::task::spawn_blocking(move || fs::read(&owned).map(|bytes| STANDARD.encode(bytes)))
        .await
        .map_err(|e| TranscribeError::Permanent(e.to_string()))?
        .map_err(|e| TranscribeError::Permanent(format!("Could not read the audio chunk: {}", e)))?;

    let mut body = serde_json::json!({
        "model": model,
        "input_audio": { "data": b64, "format": "mp3" }
    });
    if timed {
        body["response_format"] = serde_json::json!("verbose_json");
        body["timestamp_granularities"] = serde_json::json!(["word", "segment"]);
    }

    let request = async {
        let response = http_client()
            .post(TRANSCRIBE_URL)
            .bearer_auth(key)
            .header("HTTP-Referer", "https://monet.local")
            .header("X-Title", "Monet")
            .json(&body)
            .send()
            .await
            .map_err(|e| TranscribeError::Transient(network_error(&e)))?;

        let status = response.status();
        if !status.is_success() {
            let err_body = response.text().await.unwrap_or_default();
            let message = api_error(status, &err_body, model);
            if status.as_u16() == 429 || status.is_server_error() {
                return Err(TranscribeError::Transient(message));
            }
            if timed && status.as_u16() == 400 {
                return Err(TranscribeError::Permanent(timestamps_rejected(&message)));
            }
            return Err(TranscribeError::Permanent(message));
        }

        response
            .json::<T>()
            .await
            .map_err(|e| TranscribeError::Transient(format!("Invalid transcription response: {}", e)))
    };

    tokio::select! {
        r = request => r,
        _ = ctx.cancelled() => Err(TranscribeError::Cancelled),
    }
}

async fn transcribe_with_retry<T: serde::de::DeserializeOwned>(
    ctx: &JobCtx,
    path: &Path,
    model: &str,
    key: &str,
    timed: bool,
) -> Result<T, JobError> {
    let mut last = String::new();
    for attempt in 1..=MAX_ATTEMPTS {
        match transcribe_once(ctx, path, model, key, timed).await {
            Ok(response) => return Ok(response),
            Err(TranscribeError::Cancelled) => return Err(JobError::Cancelled),
            Err(TranscribeError::Permanent(m)) => return Err(JobError::Failed(m)),
            Err(TranscribeError::Transient(m)) => {
                last = m;
                if attempt < MAX_ATTEMPTS {
                    let delay = Duration::from_secs(1u64 << (attempt - 1));
                    tokio::select! {
                        _ = tokio::time::sleep(delay) => {}
                        _ = ctx.cancelled() => return Err(JobError::Cancelled),
                    }
                }
            }
        }
    }
    // O sufixo vai na frase, antes do detalhe (o toast mostra só a frase).
    let message = match last.split_once("\n\n") {
        Some((sentence, detail)) => format!("{} (after {} attempts)\n\n{}", sentence, MAX_ATTEMPTS, detail),
        None => format!("{} (after {} attempts)", last, MAX_ATTEMPTS),
    };
    Err(JobError::Failed(message))
}

// Preço por segundo de áudio no `pricing` de um modelo do catálogo. Só vale com
// `completion` zero e `prompt` acima de zero e até MAX_PRICE_PER_SECOND: os
// outros modelos cobram por token, ou trazem um valor que não é preço por
// segundo.
fn price_per_second(pricing: &serde_json::Value) -> Option<f64> {
    let number = |value: &serde_json::Value| match value {
        serde_json::Value::String(text) => text.trim().parse::<f64>().ok(),
        serde_json::Value::Number(number) => number.as_f64(),
        _ => None,
    };
    let prompt = number(&pricing["prompt"])?;
    let completion = number(&pricing["completion"])?;
    (completion == 0.0 && prompt > 0.0 && prompt <= MAX_PRICE_PER_SECOND).then_some(prompt)
}

pub(crate) async fn list_transcription_models(key: &str) -> Result<Vec<MincerModel>, String> {
    let response = http_client()
        .get("https://openrouter.ai/api/v1/models?input_modalities=audio&output_modalities=transcription")
        .bearer_auth(key)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("Could not load the models: {}", e))?;
    if !response.status().is_success() {
        return Err(format!("Could not load the models: {}", response.status()));
    }
    let raw: serde_json::Value = response
        .json()
        .await
        .map_err(|e| format!("Could not load the models: {}", e))?;
    let data = raw["data"]
        .as_array()
        .ok_or_else(|| "Unexpected response from OpenRouter.".to_string())?;
    Ok(data
        .iter()
        .filter_map(|item| {
            let id = item["id"].as_str()?.to_string();
            let name = item["name"].as_str().unwrap_or(&id).to_string();
            Some(MincerModel {
                id,
                name,
                price_per_second: price_per_second(&item["pricing"]),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn word(text: &str, start_ms: u64, end_ms: u64) -> TimedWord {
        TimedWord {
            text: text.to_string(),
            start_ms,
            end_ms,
        }
    }

    fn texts(words: &[TimedWord]) -> Vec<&str> {
        words.iter().map(|w| w.text.as_str()).collect()
    }

    // Palavras sem pontuação, como o modelo costuma devolver.
    fn plain_words() -> Vec<TimedWord> {
        vec![
            word("bonjour", 400, 800),
            word("à", 800, 900),
            word("tous", 900, 1300),
            word("on", 2000, 2150),
            word("commence", 2150, 2900),
        ]
    }

    fn segments() -> Vec<TimedWord> {
        vec![
            word("Bonjour à tous !", 400, 1300),
            word("On commence.", 2000, 2900),
        ]
    }

    #[test]
    fn words_get_the_punctuation_of_the_text() {
        let (words, timing) =
            chunk_words("Bonjour à tous ! On commence.", plain_words(), segments()).unwrap();
        assert_eq!(timing, Timing::Word);
        // O "!" solto do texto entra na palavra; os tempos são os das palavras.
        assert_eq!(
            words,
            vec![
                word("Bonjour", 400, 800),
                word("à", 800, 900),
                word("tous !", 900, 1300),
                word("On", 2000, 2150),
                word("commence.", 2150, 2900),
            ]
        );
    }

    #[test]
    fn words_that_do_not_match_the_text_give_way_to_the_segments() {
        let (words, timing) = chunk_words(
            "Un tout autre texte, sans rapport.",
            plain_words(),
            segments(),
        )
        .unwrap();
        assert_eq!(timing, Timing::Block);
        // 16 caracteres em 900 ms no primeiro trecho, 12 em 900 ms no segundo.
        // O "!" solto entra no texto de "tous", que mantém o seu tempo.
        assert_eq!(
            words,
            vec![
                word("Bonjour", 400, 793),
                word("à", 850, 906),
                word("tous !", 962, 1187),
                word("On", 2000, 2150),
                word("commence.", 2225, 2900),
            ]
        );
    }

    #[test]
    fn words_that_do_not_match_the_text_stay_as_they_came_without_segments() {
        let (words, timing) =
            chunk_words("Un tout autre texte.", plain_words(), Vec::new()).unwrap();
        assert_eq!(timing, Timing::Word);
        assert_eq!(words, plain_words());

        // Sem texto nenhum, também.
        let (words, timing) = chunk_words("", plain_words(), Vec::new()).unwrap();
        assert_eq!(timing, Timing::Word);
        assert_eq!(words, plain_words());
    }

    #[test]
    fn segments_alone_give_interpolated_words() {
        let (words, timing) =
            chunk_words("Bonjour à tous ! On commence.", Vec::new(), segments()).unwrap();
        assert_eq!(timing, Timing::Block);
        assert_eq!(
            texts(&words),
            vec!["Bonjour", "à", "tous !", "On", "commence."]
        );
        assert_eq!(words[0].start_ms, 400);
        assert_eq!(words[4].end_ms, 2900);
    }

    #[test]
    fn text_without_any_timestamp_is_an_error() {
        let error = chunk_words("Bonjour à tous !", Vec::new(), Vec::new()).unwrap_err();
        assert_eq!(
            error,
            "This transcription model didn't return timestamps, so the text can't follow the video. Choose another model in Settings › Mincer, then try again."
        );
    }

    #[test]
    fn a_chunk_without_speech_has_no_words() {
        let (words, timing) = chunk_words("  ", Vec::new(), Vec::new()).unwrap();
        assert!(words.is_empty());
        assert_eq!(timing, Timing::Word);
    }

    #[test]
    fn loose_marks_and_words_out_of_order_are_tidied() {
        let words = vec![
            word("tu", 1000, 1200),
            word("viens", 1200, 1600),
            word("?", 1600, 1600),
            // Volta no tempo: fica com o início da anterior.
            word("oui", 900, 1100),
        ];
        let (words, timing) = chunk_words("Tu viens ? Oui.", words, Vec::new()).unwrap();
        assert_eq!(timing, Timing::Word);
        assert_eq!(
            words,
            vec![
                word("Tu", 1000, 1200),
                word("viens ?", 1200, 1600),
                word("Oui.", 1600, 1600),
            ]
        );
    }

    #[test]
    fn timed_items_read_words_and_segments_in_seconds() {
        let response = json!({
            "text": "Bonjour à tous !",
            "words": [
                { "word": " Bonjour", "start": 0.4, "end": 0.8, "confidence": 0.98 },
                { "word": "à", "start": 0.8, "end": 0.9 },
                { "word": "tous", "start": 0.9, "end": 1.3 }
            ],
            "segments": [
                { "id": 0, "start": 0.4, "end": 1.3, "text": " Bonjour à tous !" }
            ]
        });
        assert_eq!(
            timed_items(&response["words"], "word"),
            vec![
                word("Bonjour", 400, 800),
                word("à", 800, 900),
                word("tous", 900, 1300)
            ]
        );
        assert_eq!(
            timed_items(&response["segments"], "text"),
            vec![word("Bonjour à tous !", 400, 1300)]
        );
    }

    #[test]
    fn timed_items_skip_what_they_cannot_read() {
        // Lista ausente, nula ou de outro tipo.
        for list in [json!(null), json!("words"), json!(12), json!({ "word": "a" })] {
            assert!(timed_items(&list, "word").is_empty(), "{list}");
        }
        assert!(timed_items(&json!({})["words"], "word").is_empty());

        let list = json!([
            { "word": "un", "start": 1.0, "end": 1.2 },
            // Sem texto, com texto vazio ou de outro tipo.
            { "start": 1.2, "end": 1.4 },
            { "word": "  ", "start": 1.2, "end": 1.4 },
            { "word": 7, "start": 1.2, "end": 1.4 },
            // Sem início, ou com início que não é número.
            { "word": "deux", "end": 1.6 },
            { "word": "trois", "start": "1.6", "end": 1.8 },
            { "word": "quatre", "start": null, "end": 2.0 },
            // Fim ausente, de outro tipo ou antes do início: vale o início.
            { "word": "cinq", "start": 2.0 },
            { "word": "six", "start": 2.2, "end": "2.4" },
            { "word": "sept", "start": 2.4, "end": 2.1 },
            // Início negativo vale zero; um item que não é objeto é ignorado.
            { "word": "huit", "start": -0.5, "end": 2.8 },
            "neuf",
            null
        ]);
        assert_eq!(
            timed_items(&list, "word"),
            vec![
                word("un", 1000, 1200),
                word("cinq", 2000, 2000),
                word("six", 2200, 2200),
                word("sept", 2400, 2400),
                word("huit", 0, 2800),
            ]
        );
    }

    #[test]
    fn timed_response_accepts_missing_words_and_segments() {
        let full: TimedResponse = serde_json::from_value(json!({
            "text": "Bonjour.",
            "language": "french",
            "duration": 1.3,
            "words": [{ "word": "Bonjour", "start": 0.4, "end": 0.8 }],
            "segments": [{ "start": 0.4, "end": 0.8, "text": "Bonjour." }]
        }))
        .unwrap();
        assert_eq!(timed_items(&full.words, "word").len(), 1);
        assert_eq!(timed_items(&full.segments, "text").len(), 1);

        let bare: TimedResponse = serde_json::from_value(json!({ "text": "Bonjour." })).unwrap();
        assert_eq!(bare.text, "Bonjour.");
        assert!(timed_items(&bare.words, "word").is_empty());
        assert!(timed_items(&bare.segments, "text").is_empty());

        let odd: TimedResponse =
            serde_json::from_value(json!({ "text": "Bonjour.", "words": null, "segments": "none" }))
                .unwrap();
        assert!(timed_items(&odd.words, "word").is_empty());
        assert!(timed_items(&odd.segments, "text").is_empty());

        // Sem `text`, a resposta não é uma transcrição.
        assert!(serde_json::from_value::<TimedResponse>(json!({ "error": "nope" })).is_err());
    }

    #[test]
    fn chunks_start_every_twenty_minutes() {
        assert_eq!(chunk_offset_ms(0), 0);
        assert_eq!(chunk_offset_ms(1), 1_200_000);
        assert_eq!(chunk_offset_ms(3), 3_600_000);
    }

    #[test]
    fn joined_chunks_add_the_offset_of_each_one() {
        let joined = join_chunks(vec![
            (
                vec![word("Bonjour", 400, 800), word("à tous.", 800, 1_199_900)],
                Timing::Word,
            ),
            (vec![word("On", 0, 150), word("commence.", 150, 900)], Timing::Word),
        ]);
        assert_eq!(joined.timing, Timing::Word);
        assert_eq!(
            joined.words,
            vec![
                word("Bonjour", 400, 800),
                word("à tous.", 800, 1_199_900),
                word("On", 1_200_000, 1_200_150),
                word("commence.", 1_200_150, 1_200_900),
            ]
        );
    }

    #[test]
    fn an_absurd_time_from_the_model_does_not_overflow() {
        let joined = join_chunks(vec![
            (vec![word("un", 0, 100)], Timing::Word),
            (vec![word("deux", u64::MAX - 10, u64::MAX)], Timing::Word),
        ]);
        assert_eq!(joined.words[1].start_ms, u64::MAX);
        assert_eq!(joined.words[1].end_ms, u64::MAX);
    }

    #[test]
    fn joined_chunks_keep_the_starts_in_order() {
        // A última palavra do primeiro pedaço passa um pouco do corte.
        let joined = join_chunks(vec![
            (vec![word("fin", 1_200_040, 1_200_300)], Timing::Word),
            (vec![word("Début", 0, 300)], Timing::Word),
        ]);
        let starts: Vec<u64> = joined.words.iter().map(|w| w.start_ms).collect();
        assert_eq!(starts, vec![1_200_040, 1_200_040]);
    }

    #[test]
    fn one_chunk_timed_by_block_makes_the_whole_transcript_by_block() {
        let joined = join_chunks(vec![
            (vec![word("Un", 0, 200)], Timing::Word),
            (vec![word("Deux", 0, 200)], Timing::Block),
            // Pedaço sem fala.
            (Vec::new(), Timing::Word),
        ]);
        assert_eq!(joined.timing, Timing::Block);
        assert_eq!(texts(&joined.words), vec!["Un", "Deux"]);
        assert_eq!(join_chunks(Vec::new()).timing, Timing::Word);
    }

    #[test]
    fn chunk_cache_round_trips_with_the_documented_shape() {
        let dir = std::env::temp_dir().join(format!("monet-transcribe-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = chunk_path(&dir, 2, "words.json");
        let words = vec![word("Bonjour", 400, 800), word("tous !", 900, 1300)];
        write_chunk_cache(&path, &words, Timing::Block).unwrap();
        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let read = read_chunk_cache(&path);
        fs::write(&path, "{\"timing\":\"word\",\"words\":[[\"cortado\"").unwrap();
        let broken = read_chunk_cache(&path);
        let missing = read_chunk_cache(&chunk_path(&dir, 3, "words.json"));
        // Um novo corte apaga os pedaços em MP3 e o cache só de texto; o texto com
        // tempo fica para a nova tentativa.
        fs::write(chunk_path(&dir, 2, "mp3"), b"audio").unwrap();
        fs::write(chunk_path(&dir, 2, "txt"), b"texte").unwrap();
        fs::write(dir.join("yt_audio.done"), b"").unwrap();
        remove_chunk_files(&dir);
        let mut left: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        left.sort();
        let _ = fs::remove_dir_all(&dir);

        assert_eq!(path.file_name().unwrap(), "chunk_002.words.json");
        assert_eq!(
            written,
            json!({ "timing": "block", "words": [["Bonjour", 400, 800], ["tous !", 900, 1300]] })
        );
        assert_eq!(read, Some((words, Timing::Block)));
        // Cache cortado ou ausente: o pedaço é transcrito de novo.
        assert_eq!(broken, None);
        assert_eq!(missing, None);
        assert_eq!(left, vec!["chunk_002.words.json", "yt_audio.done"]);
    }

    #[test]
    fn a_rejected_request_for_timestamps_keeps_the_api_detail() {
        let api = api_error(
            reqwest::StatusCode::BAD_REQUEST,
            "{\"error\":{\"message\":\"response_format verbose_json is not supported\"}}",
            "example/speech-to-text",
        );
        assert_eq!(
            timestamps_rejected(&api),
            "The transcription model rejected the request for timestamps. Choose another model in Settings › Mincer, then try again.\n\n400 Bad Request — {\"error\":{\"message\":\"response_format verbose_json is not supported\"}}"
        );
    }

    #[test]
    fn price_per_second_only_when_the_catalog_price_is_per_second() {
        let price = |prompt: &str, completion: &str| {
            price_per_second(&json!({ "prompt": prompt, "completion": completion }))
        };
        assert_eq!(price("0.0001", "0"), Some(0.0001));
        assert_eq!(price("0.00000333", "0"), Some(0.00000333));
        // O teto entra.
        assert_eq!(price("0.001", "0"), Some(0.001));
        assert_eq!(price(" 0.00006 ", "0.0"), Some(0.00006));
        // Cobrança por token.
        assert_eq!(price("0.0000025", "0.00001"), None);
        // Valores que não cabem como preço por segundo.
        assert_eq!(price("0.1", "0"), None);
        assert_eq!(price("0.36", "0"), None);
        assert_eq!(price("0.0010001", "0"), None);
        // Sem preço, preço variável ou texto que não é número.
        assert_eq!(price("0", "0"), None);
        assert_eq!(price("-1", "0"), None);
        assert_eq!(price("", "0"), None);
        assert_eq!(price("free", "0"), None);
        assert_eq!(price("NaN", "0"), None);
        assert_eq!(price("0.0001", "NaN"), None);
    }

    #[test]
    fn price_per_second_reads_numbers_and_survives_missing_fields() {
        assert_eq!(
            price_per_second(&json!({ "prompt": 0.0002, "completion": 0 })),
            Some(0.0002)
        );
        // `completion` ausente não é zero: o preço fica desconhecido.
        assert_eq!(price_per_second(&json!({ "prompt": "0.0002" })), None);
        assert_eq!(price_per_second(&json!({ "completion": "0" })), None);
        assert_eq!(
            price_per_second(&json!({ "prompt": null, "completion": "0" })),
            None
        );
        assert_eq!(price_per_second(&json!(null)), None);
        assert_eq!(price_per_second(&json!("0.0002")), None);
        assert_eq!(price_per_second(&json!({ "id": "example/model" })["pricing"]), None);
    }
}
