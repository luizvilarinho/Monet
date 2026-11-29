mod books;
mod docs_folder;
mod documents;
mod mincer;
mod ocr;
pub mod rag;
mod screenshot;
mod speech;
mod sse;
mod vec_db;

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_sql::{Migration, MigrationKind};

// Mostra e foca uma janela pelo label, restaurando-a caso esteja minimizada.
fn show_and_focus_window(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

// Alterna a janela assistant: esconde se ja estiver visivel e focada,
// caso contrario mostra e foca.
fn toggle_assistant_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("assistant") {
        let visible = window.is_visible().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = window.hide();
        } else {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            // Sinaliza a exibicao para a janela assistant criar uma conversa
            // nova e zerada. So emitido ao MOSTRAR (nunca ao esconder).
            let _ = app.emit_to("assistant", "assistant-shown", ());
        }
    }
}

// Alterna a janela keep (nota do dia): esconde se ja estiver visivel e focada,
// caso contrario mostra e foca. `keep-shown` avisa o frontend para recarregar
// a nota do dia atual (so emitido ao MOSTRAR, nunca ao esconder).
fn toggle_keep_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("keep") {
        let visible = window.is_visible().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = window.hide();
        } else {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit_to("keep", "keep-shown", ());
        }
    }
}

// Botao "Open Monet" da janela keep: mostra/foca a main e pede a ela para
// abrir a nota do dia atual do Calendar.
#[tauri::command]
fn open_main_window(app: AppHandle) {
    show_and_focus_window(&app, "main");
    let _ = app.emit_to("main", "open-today-note", ());
}

// Cards do calendario da keep: mostra/foca a main e pede a ela para abrir a
// nota (ou a task) clicada.
#[tauri::command]
fn open_note_in_main(app: AppHandle, note_id: String) {
    show_and_focus_window(&app, "main");
    let _ = app.emit_to("main", "open-note", note_id);
}

#[tauri::command]
fn open_task_in_main(app: AppHandle, task_id: String) {
    show_and_focus_window(&app, "main");
    let _ = app.emit_to("main", "open-task", task_id);
}
use tokio::sync::oneshot;
use tokio::time::timeout;

const STREAM_CHUNK_TIMEOUT: Duration = Duration::from_secs(30);

struct RequestRegistry(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamChunkEvent {
    request_id: String,
    text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamReasoningEvent {
    request_id: String,
    text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamDoneEvent {
    request_id: String,
    model: String,
    completion_tokens: u64,
    duration_secs: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamErrorEvent {
    request_id: String,
    code: String,
    message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolCallItem {
    tool_name: String,
    arguments_json: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamToolCallEvent {
    request_id: String,
    tool_calls: Vec<ToolCallItem>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamToolCallStartedEvent {
    request_id: String,
    // Nome da 1ª tool, quando já vem no 1º delta (senão vazio).
    tool_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelInfo {
    id: String,
    name: String,
    description: Option<String>,
    supports_vision: bool,
    supports_tools: bool,
}

#[derive(Deserialize)]
struct OpenRouterModelsResponse {
    data: Vec<OpenRouterModel>,
}

#[derive(Deserialize)]
struct OpenRouterModelArchitecture {
    input_modalities: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct OpenRouterModel {
    id: String,
    name: Option<String>,
    description: Option<String>,
    architecture: Option<OpenRouterModelArchitecture>,
    supported_parameters: Option<Vec<String>>,
}

fn key_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("config dir unavailable: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("failed to ensure config dir: {}", e))?;
    Ok(dir.join(name))
}

pub(crate) fn read_key(app: &AppHandle, name: &str) -> Option<String> {
    let path = key_file(app, name).ok()?;
    let content = fs::read_to_string(&path).ok()?;
    let trimmed = content.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn save_key(app: &AppHandle, name: &str, key: String) -> Result<(), String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return Err("empty key".into());
    }
    let path = key_file(app, name)?;
    fs::write(&path, trimmed).map_err(|e| format!("failed to save key: {}", e))?;
    Ok(())
}

fn clear_key(app: &AppHandle, name: &str) -> Result<(), String> {
    let path = key_file(app, name)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("failed to remove key: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn save_openrouter_key(app: AppHandle, key: String) -> Result<(), String> {
    save_key(&app, "openrouter_key", key)
}

#[tauri::command]
fn has_openrouter_key(app: AppHandle) -> Result<bool, String> {
    Ok(read_key(&app, "openrouter_key").is_some())
}

#[tauri::command]
fn clear_openrouter_key(app: AppHandle) -> Result<(), String> {
    clear_key(&app, "openrouter_key")
}

#[tauri::command]
fn save_tavily_key(app: AppHandle, key: String) -> Result<(), String> {
    save_key(&app, "tavily_key", key)
}

#[tauri::command]
fn has_tavily_key(app: AppHandle) -> Result<bool, String> {
    Ok(read_key(&app, "tavily_key").is_some())
}

#[tauri::command]
fn clear_tavily_key(app: AppHandle) -> Result<(), String> {
    clear_key(&app, "tavily_key")
}

#[tauri::command]
fn get_tavily_key(app: AppHandle) -> Result<Option<String>, String> {
    Ok(read_key(&app, "tavily_key"))
}

// Chave opcional do OpenAlex (Radar e Papers): sem ela as consultas saem sem o
// parâmetro `api_key`, com o orçamento diário gratuito.
#[tauri::command]
fn save_openalex_key(app: AppHandle, key: String) -> Result<(), String> {
    save_key(&app, "openalex_key", key)
}

#[tauri::command]
fn has_openalex_key(app: AppHandle) -> Result<bool, String> {
    Ok(read_key(&app, "openalex_key").is_some())
}

#[tauri::command]
fn clear_openalex_key(app: AppHandle) -> Result<(), String> {
    clear_key(&app, "openalex_key")
}

#[tauri::command]
fn get_openalex_key(app: AppHandle) -> Result<Option<String>, String> {
    Ok(read_key(&app, "openalex_key"))
}

// Verificação da chave salva (Settings). A chave não volta ao frontend: só os
// 4 últimos caracteres.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenRouterKeyInfo {
    last4: String,
    ok: bool,
    // Crédito restante do limite da chave; None quando a chave não tem limite.
    limit_remaining: Option<f64>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OpenRouterKeyResponse {
    data: OpenRouterKeyData,
}

#[derive(Deserialize)]
struct OpenRouterKeyData {
    limit_remaining: Option<f64>,
}

fn key_suffix(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    chars[chars.len().saturating_sub(4)..].iter().collect()
}

fn key_check_error(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        401 | 403 => "OpenRouter rejected this key. Check it or create a new one.".to_string(),
        402 => "This key has no credits left. Add credits on OpenRouter.".to_string(),
        429 => "Too many requests to OpenRouter. Try again in a moment.".to_string(),
        s if s >= 500 => "OpenRouter is having trouble right now. Try again later.".to_string(),
        _ => format!("OpenRouter returned an error ({}).", status),
    }
}

// None sem chave salva. Uma falha da verificação vem em `error`, não como Err.
#[tauri::command]
async fn openrouter_key_info(app: AppHandle) -> Result<Option<OpenRouterKeyInfo>, String> {
    let Some(key) = read_key(&app, "openrouter_key") else {
        return Ok(None);
    };
    let last4 = key_suffix(&key);
    let resp = documents::http_client()
        .get("https://openrouter.ai/api/v1/key")
        .bearer_auth(&key)
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .send()
        .await;
    let result = match resp {
        Err(e) => {
            eprintln!("OpenRouter key check: {}", e);
            Err("Could not reach OpenRouter to check the key. Check your connection.".to_string())
        }
        Ok(r) if r.status().is_success() => r
            .json::<OpenRouterKeyResponse>()
            .await
            .map(|parsed| parsed.data.limit_remaining)
            .map_err(|e| format!("OpenRouter sent an unexpected answer ({}).", e)),
        Ok(r) => Err(key_check_error(r.status())),
    };
    Ok(Some(match result {
        Ok(limit_remaining) => OpenRouterKeyInfo { last4, ok: true, limit_remaining, error: None },
        Err(error) => OpenRouterKeyInfo { last4, ok: false, limit_remaining: None, error: Some(error) },
    }))
}

#[tauri::command]
async fn extract_pdf_text(bytes: Vec<u8>) -> Result<String, String> {
    pdf_text_from_mem(bytes).await
}

// Compartilhado com o Mincer. Roda fora da thread async; panic do pdf_extract
// (PDF corrompido) vira erro em vez de derrubar o app.
pub(crate) async fn pdf_text_from_mem(bytes: Vec<u8>) -> Result<String, String> {
    let join = tokio::task::spawn_blocking(move || pdf_extract::extract_text_from_mem(&bytes)).await;
    let text = match join {
        Err(e) if e.is_panic() => {
            return Err("Corrupted PDF or unsupported format".into());
        }
        Err(e) => {
            eprintln!("pdf_extract join error: {}", e);
            return Err("Failed to process PDF".into());
        }
        Ok(Err(e)) => {
            eprintln!("pdf_extract error: {}", e);
            return Err("Corrupted PDF or unsupported format".into());
        }
        Ok(Ok(t)) => t,
    };
    if text.trim().is_empty() {
        return Err("PDF has no extractable text (may be scanned)".into());
    }
    Ok(text)
}

#[tauri::command]
async fn save_chat_doc(app: AppHandle, filename: String, content: String) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let docs_dir = data_dir.join("chat-docs");
    std::fs::create_dir_all(&docs_dir).map_err(|e| e.to_string())?;

    // Rejeita qualquer filename que não seja um nome simples (sem componentes de
    // diretório, sem `..`, sem path absoluto). `file_name()` extrai apenas o
    // último componente; se o resultado diferir do input, há tentativa de escapar
    // do diretório chat-docs — bloqueia a escrita arbitrária de arquivo.
    let safe_name = std::path::Path::new(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid filename".to_string())?;
    if safe_name != filename {
        return Err("Invalid filename: path components are not allowed".into());
    }

    let file_path = docs_dir.join(safe_name);
    std::fs::write(&file_path, &content).map_err(|e| e.to_string())?;
    Ok(file_path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn read_chat_doc(app: AppHandle, path: String) -> Result<String, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let docs_dir = data_dir.join("chat-docs");
    let canonical_path = std::path::Path::new(&path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let canonical_docs = docs_dir
        .canonicalize()
        .unwrap_or_else(|_| docs_dir.clone());
    if !canonical_path.starts_with(&canonical_docs) {
        return Err("Access denied: path is outside chat-docs directory".into());
    }
    std::fs::read_to_string(&canonical_path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_chat_doc(app: AppHandle, path: String) -> Result<(), String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let docs_dir = data_dir.join("chat-docs");
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Ok(());
    }
    let canonical_path = p.canonicalize().map_err(|e| e.to_string())?;
    let canonical_docs = docs_dir
        .canonicalize()
        .unwrap_or_else(|_| docs_dir.clone());
    if !canonical_path.starts_with(&canonical_docs) {
        return Err("Access denied: path is outside chat-docs directory".into());
    }
    std::fs::remove_file(&canonical_path).map_err(|e| e.to_string())?;
    Ok(())
}

// Diálogo nativo de salvar + escrita do texto. false = cancelado.
async fn save_text_with_dialog(
    default_name: String,
    content: String,
    filter_label: &'static str,
    extension: &'static str,
) -> Result<bool, String> {
    let result = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&default_name)
            .add_filter(filter_label, &[extension])
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    match result {
        None => Ok(false),
        Some(path) => {
            std::fs::write(&path, content.as_bytes())
                .map_err(|e| format!("failed to save: {}", e))?;
            Ok(true)
        }
    }
}

#[tauri::command]
async fn export_markdown(default_name: String, content: String) -> Result<bool, String> {
    save_text_with_dialog(default_name, content, "Markdown", "md").await
}

#[tauri::command]
async fn export_csv(default_name: String, content: String) -> Result<bool, String> {
    save_text_with_dialog(default_name, content, "CSV", "csv").await
}

pub(crate) fn is_valid_model_id(model: &str) -> bool {
    if model.is_empty() || model.len() > 200 {
        return false;
    }
    let mut parts = model.splitn(2, '/');
    let provider = match parts.next() {
        Some(p) if !p.is_empty() => p,
        _ => return false,
    };
    let name = match parts.next() {
        Some(n) if !n.is_empty() => n,
        _ => return false,
    };
    let valid_char =
        |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':');
    provider.chars().all(valid_char) && name.chars().all(valid_char)
}

#[tauri::command]
async fn openrouter_list_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    let key = read_key(&app, "openrouter_key").ok_or_else(|| "OPENROUTER_KEY_MISSING".to_string())?;
    let client = documents::http_client();
    let resp = client
        .get("https://openrouter.ai/api/v1/models")
        .bearer_auth(&key)
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .send()
        .await
        .map_err(|e| format!("network error: {}", e))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        eprintln!("OpenRouter list_models {} body: {}", status, body);
        return Err(format!("OpenRouter responded {}", status));
    }

    let parsed: OpenRouterModelsResponse = resp
        .json()
        .await
        .map_err(|e| format!("invalid response: {}", e))?;

    let models = parsed
        .data
        .into_iter()
        .filter(|m| is_valid_model_id(&m.id))
        .map(|m| {
            let supports_vision = m
                .architecture
                .as_ref()
                .and_then(|a| a.input_modalities.as_ref())
                .map(|mods| mods.iter().any(|s| s == "image"))
                .unwrap_or(false);
            let supports_tools = m
                .supported_parameters
                .as_ref()
                .map(|params| params.iter().any(|s| s == "tools"))
                .unwrap_or(false);
            ModelInfo {
                name: m.name.clone().unwrap_or_else(|| m.id.clone()),
                id: m.id,
                description: m.description,
                supports_vision,
                supports_tools,
            }
        })
        .collect();
    Ok(models)
}

#[tauri::command]
async fn deep_research_generate_sub_queries(
    app: AppHandle,
    query: String,
    snippets_summary: String,
    model: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    let key = read_key(&app, "openrouter_key")
        .ok_or_else(|| "OPENROUTER_KEY_MISSING".to_string())?;

    let year = current_date.get(..4).unwrap_or("2025");

    let prompt = format!(
        "Current date: {current_date}\n\nYou are a research query strategist. Given a user question and the titles of initial search results, generate 3 search queries that fill the most important gaps not yet covered.\n\nUser question: {query}\n\nInitial results already cover:\n{snippets_summary}\n\nRules:\n1. Write queries as a search engine would receive them: short noun phrases with canonical terms. No filler words, no pronouns, no question syntax.\n2. Each query must target a meaningfully different angle — no overlapping with existing results or with each other.\n3. If the topic involves a named study, paper, or report — even if not explicitly asked — dedicate at least one query to finding the primary source (include author, institution, year, or terms like \"arxiv\", \"pdf\", \"paper\", \"doi\", \"journal\").\n4. Use the current year ({year}) or \"latest\" as a temporal signal when recency matters.\n5. Language: use English for global/technical topics; use the question's language for region-specific topics (local news, government, culture).\n\nCommon gap dimensions to consider: primary sources, criticism/limitations, alternative viewpoints, technical details, real-world applications, comparisons, historical context, recent developments.\n\nReturn a JSON object with a \"queries\" field containing an array of 3 strings, nothing else."
    );

    let body = serde_json::json!({
        "model": model,
        "messages": [{ "role": "user", "content": prompt }],
        "max_tokens": 400,
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "sub_queries",
                "strict": true,
                "schema": {
                    "type": "object",
                    "properties": {
                        "queries": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["queries"],
                    "additionalProperties": false
                }
            }
        },
    });

    let client = documents::http_client();
    let resp = match client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(&key)
        .header("Content-Type", "application/json")
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return Ok(vec![]),
    };

    if !resp.status().is_success() {
        return Ok(vec![]);
    }

    let data: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Ok(vec![]),
    };

    let content = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    fn extract_strings(value: &serde_json::Value) -> Option<Vec<String>> {
        let arr = value
            .get("queries")
            .and_then(|q| q.as_array())
            .or_else(|| value.as_array())?;
        let strings: Vec<String> = arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .take(3)
            .collect();
        Some(strings)
    }

    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&content) {
        if let Some(strings) = extract_strings(&parsed) {
            return Ok(strings);
        }
    }

    if let (Some(start), Some(end)) = (content.find('['), content.rfind(']')) {
        if end > start {
            let slice = &content[start..=end];
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(slice) {
                if let Some(strings) = extract_strings(&parsed) {
                    return Ok(strings);
                }
            }
        }
    }

    Ok(vec![])
}

// Modelo interno do "bibliotecário" (triagem/julgamento de fontes web). Não é
// exposto ao usuário; trocável por 1 constante. Usa response_format json_object
// (JSON mode) — não json_schema strict, cujo suporte varia por rota no OpenRouter.
const LIBRARIAN_MODEL: &str = "deepseek/deepseek-chat";

// Extrai um array de strings de um Value: tenta a chave dada, senão o próprio
// array (fallback quando o modelo devolve só o array). Espelha o parsing
// tolerante de deep_research_generate_sub_queries.
fn librarian_extract_field(value: &serde_json::Value, field: &str) -> Option<Vec<String>> {
    let arr = value
        .get(field)
        .and_then(|q| q.as_array())
        .or_else(|| value.as_array())?;
    let strings: Vec<String> = arr
        .iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();
    Some(strings)
}

// Chama o LIBRARIAN_MODEL com o prompt dado (JSON mode) e extrai o array de
// strings do campo `field`. Retorna Ok(vec![]) em qualquer falha de rede/status/
// parse — nunca grava sem uma decisão parseada.
async fn librarian_decide(
    app: &AppHandle,
    prompt: String,
    field: &str,
) -> Result<Vec<String>, String> {
    let key = match read_key(app, "openrouter_key") {
        Some(k) => k,
        None => return Ok(vec![]),
    };

    let body = serde_json::json!({
        "model": LIBRARIAN_MODEL,
        "messages": [{ "role": "user", "content": prompt }],
        "max_tokens": 300,
        "response_format": { "type": "json_object" },
    });

    let client = documents::http_client();
    let resp = match client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(&key)
        .header("Content-Type", "application/json")
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return Ok(vec![]),
    };

    if !resp.status().is_success() {
        return Ok(vec![]);
    }

    let data: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Ok(vec![]),
    };

    let content = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&content) {
        if let Some(strings) = librarian_extract_field(&parsed, field) {
            return Ok(strings);
        }
    }

    // Fallback: extrai o primeiro {...} ou [...] do conteúdo.
    for (open, close) in [('{', '}'), ('[', ']')] {
        if let (Some(start), Some(end)) = (content.find(open), content.rfind(close)) {
            if end > start {
                let slice = &content[start..=end];
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(slice) {
                    if let Some(strings) = librarian_extract_field(&parsed, field) {
                        return Ok(strings);
                    }
                }
            }
        }
    }

    Ok(vec![])
}

// Triagem: decide quais URLs candidatas valem o extract (e possível gravação
// permanente). Barra deliberadamente conservadora. Retorna as URLs selecionadas
// (o TS filtra contra o conjunto de candidatas).
#[tauri::command]
async fn librarian_triage(
    app: AppHandle,
    question: String,
    candidates_block: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    let prompt = format!(
        "Current date: {current_date}\n\nYou are a conservative library curator. Given a user's question and a list of candidate web pages (URL, title, snippet), select ONLY the ones genuinely worth extracting and possibly saving permanently to a personal knowledge base.\n\nUser question: {question}\n\nCandidates:\n{candidates_block}\n\nRules:\n1. Set the bar HIGH. Select only durable, substantial sources: reference articles, documentation, papers, in-depth analyses, primary sources. \n2. Reject ephemeral or trivial news, navigation/aggregator/listicle/SEO pages, redundant results, and anything shallow.\n3. URLs marked [CITED] were referenced in the answer and have a slight priority, but must still clear the same bar.\n4. When in doubt, do NOT select. It is fine to select nothing.\n\nReturn a JSON object of the form {{\"urls\": [\"<url>\", ...]}} containing only the selected URLs (verbatim from the list), nothing else. If nothing qualifies, return {{\"urls\": []}}."
    );
    librarian_decide(&app, prompt, "urls").await
}

// Julgamento: lê o conteúdo real extraído de cada fonte e decide qual presta
// como material de referência permanente (rejeita paywall/teaser, boilerplate,
// páginas de erro/login, conteúdo vazio ou irrelevante).
#[tauri::command]
async fn librarian_judge(
    app: AppHandle,
    question: String,
    sources_block: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    let prompt = format!(
        "Current date: {current_date}\n\nYou are a quality judge for a personal knowledge base. For each source below you are given its URL and the REAL extracted content. Decide, per source, whether the actual content is worth keeping as permanent reference material.\n\nUser question: {question}\n\nSources:\n{sources_block}\n\nRules:\n1. REJECT paywalled teasers (only a public preview with no real substance), boilerplate, error/login pages, empty content, and content irrelevant to the question.\n2. APPROVE only sources with substantive, usable content.\n3. When in doubt, reject.\n\nReturn a JSON object of the form {{\"approved\": [\"<url>\", ...]}} listing only the approved URLs (verbatim), nothing else. If none qualify, return {{\"approved\": []}}."
    );
    librarian_decide(&app, prompt, "approved").await
}

// Converte o tópico do turno em 1-2 queries bibliográficas canônicas para o
// Crossref (termos-chave, sem sintaxe de pergunta). Retorna as queries.
#[tauri::command]
async fn librarian_academic_query(
    app: AppHandle,
    question: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    let prompt = format!(
        "Current date: {current_date}\n\nYou turn a user's question into bibliographic search queries for the Crossref scholarly database. Produce concise queries made of key terms and canonical terminology only — NO question phrasing, NO punctuation of a question.\n\nUser question: {question}\n\nRules:\n1. Capture BOTH the broad subject AND the specific angle of the question — the particular author, concept, relation, or claim the user is actually asking about. Do NOT reduce the query to the single most prominent noun; a query that keeps only the general topic and drops the specific angle is wrong.\n2. If the question relates two or more entities (e.g. one author's treatment of another, one concept applied to another), the query must anchor on ALL of them together, not just the dominant one.\n3. Return at most 2 concise bibliographic search queries (keywords/terminology only, no question phrasing). Prefer terms that would appear in a paper title/abstract.\n4. If the question is not a research topic, return an empty list.\n\nReturn a JSON object of the form {{\"queries\": [\"...\", \"...\"]}}, nothing else. If nothing qualifies, return {{\"queries\": []}}."
    );
    librarian_decide(&app, prompt, "queries").await
}

// Filtro de relevância acadêmica: dado título/ano/abstract de cada candidato do
// Crossref, aprova apenas os DOIs genuinamente on-topic e substanciais, com barra
// conservadora e barra extra quando falta abstract. Retorna os DOIs aprovados
// (o TS filtra contra o conjunto de candidatos e aplica o cap de 3).
#[tauri::command]
async fn librarian_academic_relevance(
    app: AppHandle,
    question: String,
    candidates_block: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    let prompt = format!(
        "Current date: {current_date}\n\nYou are a conservative curator selecting scholarly papers to save permanently to a personal knowledge base. For each candidate you are given its DOI, Title, Year, and Abstract (Abstract may be '(none)').\n\nUser question: {question}\n\nCandidates:\n{candidates_block}\n\nRules:\n1. Approve a paper ONLY if it addresses the SPECIFIC focus of the question — the particular author, concept, relation, or claim being asked about — not merely the broad subject area. A paper that shares only the general topic, or that matches just because a keyword happens to appear, does NOT qualify.\n2. If the question relates two or more entities, the paper must actually engage with that relation or with all of them together; treating only one of them is not enough.\n3. If a candidate has NO abstract and the title matches only the broad subject, or the match is ambiguous, reject it. With no abstract, approve only when the title unequivocally addresses the specific focus of the question.\n4. Set the bar HIGH and approve at most 3. When in doubt, reject. It is fine to approve nothing.\n\nReturn a JSON object of the form {{\"dois\": [\"<doi>\", ...]}} listing only the approved DOIs (verbatim from the list), nothing else. If none qualify, return {{\"dois\": []}}."
    );
    librarian_decide(&app, prompt, "dois").await
}

// Prompt de geração de consultas do Radar ("radar"), do Papers ("papers") e do
// /since ("since"). `focus` é o mapa de foco (ou, no /since, o texto da nota, só
// para o modelo identificar o assunto); o app ainda limpa cada consulta antes de
// buscar. `kind` desconhecido = None.
fn radar_queries_prompt(
    kind: &str,
    focus: &str,
    instruction: &str,
    since: &str,
    current_date: &str,
) -> Option<String> {
    let prompt = match kind {
        "radar" => format!(
            r#"Current date: {current_date}

You plan web and scholarly searches for a personal "what is new" radar. The focus map below lists what the user studies and works on: notebooks, recent note titles, tags, plans, books in progress, board cards and an optional radar profile (subjects to follow, preferred sources, what to ignore). Only news published since {since} matter.

User request (may be empty): {instruction}

Focus map:
{focus}

Rules:
1. Pick the 3 to 6 subjects most worth following now. The first line of the focus map names the scope:
   - all notebooks: first the subjects the radar profile says to follow, then the most active notebooks, plans and books;
   - a notebook, a tag or a board: search only for the subjects of that scope (its notes, plans, books, cards and tags). Use the profile's Follow list only for the subjects that match the scope, and never add a Follow subject the scope does not touch;
   - in every scope the profile's Sources and Ignore lines apply: prefer those sources and never search for what the profile says to ignore.
   If the user request names a subject, focus on it.
2. Each query is 2 to 8 key terms: names of technologies, fields, methods, authors, standards, products or organizations. NO personal details, NO note text, NO sentences, NO question phrasing, NO dates.
3. Prefix each query with its kind: "news: " (events, announcements, articles), "release: " (new versions, changelogs, tool or product releases) or "paper: " (scholarly research, in English terminology). At most 3 queries of each kind.
4. If the focus map gives nothing to search for and the user request names no subject, return an empty list.

Return a JSON object of the form {{"queries": ["news: ...", "release: ...", "paper: ..."]}}, nothing else."#
        ),
        "papers" => format!(
            r#"Current date: {current_date}

You plan searches in the OpenAlex scholarly database to find the essential papers on what the user studies. The focus map below lists the notebook or scope in question: note titles, tags, plans, books and profiles.

User request (may be empty): {instruction}

Focus map:
{focus}

Rules:
1. Choose the 1 or 2 central research topics of the focus map (or the topic the user request names). A line starting with "Radar profile (ignore only)" lists what the user wants left out: never search for it.
2. Each query is 2 to 6 key terms, as they would appear in paper titles and abstracts, in English canonical terminology. NO personal details, NO note text, NO question phrasing, NO years.
3. Prefix each query with "paper: ". At most 2 queries.
4. If the focus map has no research topic and the user request names none, return an empty list.

Return a JSON object of the form {{"queries": ["paper: ...", "paper: ..."]}}, nothing else."#
        ),
        "since" => format!(
            r#"Current date: {current_date}

You plan web searches to find what changed, since {since}, about the subject of a note the user wrote. Use the note only to identify its subject; never copy its sentences.

User instruction (may be empty): {instruction}

Note:
{focus}

Rules:
1. Identify the 1 to 3 specific subjects of the note (technologies, laws, standards, products, people, organizations, methods). If the instruction names a focus, follow it.
2. Each query is 2 to 8 key terms. NO personal details, NO sentences from the note, NO question phrasing, NO dates.
3. Prefix each query with "web: ". At most 3 queries.
4. If the note has no searchable subject, return an empty list.

Return a JSON object of the form {{"queries": ["web: ...", "web: ..."]}}, nothing else."#
        ),
        _ => return None,
    };
    Some(prompt)
}

// Consultas de busca do Radar, do Papers e do /since: o modelo do bibliotecário
// lê o mapa de foco (ou a nota) e devolve linhas "<tipo>: <termos>". Falha de
// rede, de chave ou de parse = lista vazia; o TS limpa e limita cada consulta.
#[tauri::command]
async fn radar_plan_queries(
    app: AppHandle,
    kind: String,
    focus: String,
    instruction: String,
    since: String,
    current_date: String,
) -> Result<Vec<String>, String> {
    match radar_queries_prompt(&kind, &focus, &instruction, &since, &current_date) {
        Some(prompt) => librarian_decide(&app, prompt, "queries").await,
        None => Ok(vec![]),
    }
}

#[tauri::command]
async fn deep_research_rerank(
    app: AppHandle,
    query: String,
    documents: Vec<String>,
    model: String,
    top_n: usize,
) -> Result<Vec<usize>, String> {
    let key = read_key(&app, "openrouter_key")
        .ok_or_else(|| "OPENROUTER_KEY_MISSING".to_string())?;
    let scored = rag::rerank(&key, &model, &query, &documents, top_n).await?;
    Ok(scored.into_iter().map(|(i, _)| i).collect())
}

#[tauri::command]
async fn web_search_route(
    app: AppHandle,
    history: Vec<serde_json::Value>,
    last_message: String,
    current_date: String,
) -> Result<serde_json::Value, String> {
    let key = read_key(&app, "openrouter_key")
        .ok_or_else(|| "OPENROUTER_KEY_MISSING".to_string())?;

    // Truncate fallback query to Tavily's ~400-char limit
    let fallback_query: String = last_message.chars().take(380).collect();
    let year = current_date.get(..4).unwrap_or("2025");

    let system_prompt = format!("Current date: {current_date}\n\nYou are a search routing assistant. Your job is to analyze the conversation and the latest user message to decide whether a web search is needed, and if so, to generate optimal search queries.\n\n---\n\n## STEP 1 — Decide if search is needed\n\nSet \"needsSearch\": true if ANY of the following apply:\n- The question involves current events, recent news, live prices, or real-time data\n- The question implies recency (\"latest\", \"current\", \"now\", \"today\", \"this year\", \"recently\", \"just released\")\n- The question is about a specific person, company, product, library, framework, model, or technology that may have changed or evolved since training\n- The question requires verifying a specific fact, statistic, or claim\n- The question asks for documentation, changelogs, release notes, or API specs\n- The user shares or pastes external content (article, post, tweet, summary) that references a study, report, paper, or research finding — the implicit need is to locate and verify the original primary source\n- The answer cannot be reliably derived from the conversation context alone\n\nSet \"needsSearch\": false ONLY if the question is:\n- About programming language fundamentals (loops, data structures, algorithms, design patterns that haven't changed in years)\n- Purely mathematical or logical reasoning\n- Creative writing or brainstorming with no factual dependency\n- Already fully answerable from the conversation history\n\nWhen uncertain, prefer true — an unnecessary search is cheaper than a wrong answer.\n\n---\n\n## STEP 2 — Classify search intent\n\nClassify the question into one of these categories. This classification determines both query strategy and query count.\n\n| Intent       | Description                                      | Queries |\n|--------------|--------------------------------------------------|---------|\n| FACTUAL      | A specific fact, stat, definition, or claim       | 1-2     |\n| TECHNICAL    | Docs, APIs, configs, libraries, changelogs        | 2       |\n| COMPARATIVE  | Comparing tools, approaches, or options           | 2-3     |\n| NEWS         | Recent events, announcements, releases            | 2-3     |\n| EXPLORATORY  | Broad research, open-ended investigation          | 3-4     |\n| SOURCE_TRACE | Content shared by user references a study or      | 2-3     |\n|              | paper — goal is finding the original source       |         |\n\n---\n\n## STEP 3 — Generate queries\n\nRules:\n1. Write queries as a search engine would receive them: short noun phrases with canonical terms. No filler words, no pronouns, no question syntax.\n2. Each query must target a meaningfully different angle — no overlapping result sets.\n3. If the topic involves a named study, paper, or report — whether the user asks about it directly OR shares content that references it — dedicate at least one query to finding the primary source. Extract identifying details from the content (university, author names, institution, journal, year, sample size, key finding) and use them as query terms. Combine with source signals like \"arxiv\", \"pdf\", \"paper\", \"doi\", \"journal\", \"pubmed\", or the institution name.\n4. If the conversation has an established topic context, inherit it into the queries instead of generating generic ones.\n5. For follow-up questions, incorporate the established topic but generate fresh queries — do not repeat previous searches.\n6. Use the current year ({year}) or \"latest\" as a temporal signal when recency matters.\n7. Language: use English for global/technical topics; use the user's language for region-specific topics (local news, government, culture).\n\n### Query rewriting examples\n\nBAD:  \"does DeepSeek V3 support function calling?\"\nGOOD: \"DeepSeek V3 function calling support\"\n\nBAD:  \"what is the latest version of Angular?\"\nGOOD: \"Angular latest version {year} release\"\n\nBAD:  \"how to fix memory leaks in Angular\"\nGOOD: \"Angular memory leak fix takeUntilDestroyed\"\n\nBAD:  \"who is the current CEO of OpenAI?\"\nGOOD: \"OpenAI CEO {year}\"\n\n### Source tracing examples\n\nUser shares a post saying \"MIT researchers found that LLM agents fail 43% of multi-step tasks\":\n→ \"MIT LLM agents multi-step task failure rate paper {year}\"\n→ \"LLM agent reliability benchmark study arxiv\"\n\nUser shares an article mentioning \"a Stanford study showed 80% of developers using Copilot introduced more security vulnerabilities\":\n→ \"Stanford Copilot security vulnerabilities developer study\"\n→ \"AI code assistant security risk research paper pdf\"\n→ \"GitHub Copilot code quality security academic study\"\n\n---\n\n## OUTPUT\n\nReturn only valid JSON, no markdown, no explanation, no preamble.\n\n{{\"needsSearch\": true, \"intent\": \"FACTUAL\", \"queries\": [\"query1\", \"query2\"]}}\n\nIf needsSearch is false, set intent to null and queries to [].");

    // Flatten history to text-only to avoid sending image base64 data to the routing model
    let history_slice = if history.len() > 10 {
        &history[history.len() - 10..]
    } else {
        &history[..]
    };

    fn extract_text_content(content: &serde_json::Value) -> String {
        match content {
            serde_json::Value::String(s) => s.clone(),
            serde_json::Value::Array(blocks) => blocks
                .iter()
                .filter_map(|b| {
                    if b.get("type").and_then(|t| t.as_str()) == Some("text") {
                        b.get("text").and_then(|t| t.as_str()).map(|s| s.to_string())
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
                .join(" "),
            _ => String::new(),
        }
    }

    let text_history: Vec<serde_json::Value> = history_slice
        .iter()
        .filter_map(|msg| {
            let role = msg.get("role")?.as_str()?;
            let content = msg.get("content")?;
            let text = extract_text_content(content);
            if text.is_empty() {
                return None;
            }
            Some(serde_json::json!({ "role": role, "content": text }))
        })
        .collect();

    let mut messages = vec![serde_json::json!({ "role": "system", "content": &system_prompt })];
    messages.extend(text_history);
    messages.push(serde_json::json!({ "role": "user", "content": &last_message }));

    let body = serde_json::json!({
        "model": "openai/gpt-4.1-mini",
        "messages": messages,
        "max_tokens": 350,
    });

    let client = documents::http_client();
    let resp = match client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(&key)
        .header("Content-Type", "application/json")
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return Ok(serde_json::json!({ "needsSearch": true, "queries": [fallback_query] })),
    };

    if !resp.status().is_success() {
        return Ok(serde_json::json!({ "needsSearch": true, "queries": [fallback_query] }));
    }

    let data: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Ok(serde_json::json!({ "needsSearch": true, "queries": [fallback_query] })),
    };

    let content = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    fn parse_route_json(s: &str) -> Option<serde_json::Value> {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(s) {
            return Some(v);
        }
        // Fallback: extract first {...} substring for cases where the model wraps in markdown
        if let (Some(start), Some(end)) = (s.find('{'), s.rfind('}')) {
            if end > start {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s[start..=end]) {
                    return Some(v);
                }
            }
        }
        None
    }

    if let Some(parsed) = parse_route_json(&content) {
        let needs_search = parsed
            .get("needsSearch")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let queries: Vec<String> = parsed
            .get("queries")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str())
                    .map(|s| s.chars().take(380).collect::<String>())
                    .filter(|s| !s.is_empty())
                    .take(3)
                    .collect()
            })
            .unwrap_or_default();
        let queries = if queries.is_empty() { vec![fallback_query.clone()] } else { queries };
        return Ok(serde_json::json!({ "needsSearch": needs_search, "queries": queries }));
    }

    Ok(serde_json::json!({ "needsSearch": true, "queries": [fallback_query] }))
}

#[derive(Deserialize)]
struct ChatMessageInput {
    role: String,
    content: serde_json::Value,
}

fn spawn_openrouter_stream(
    app: AppHandle,
    registry: State<'_, RequestRegistry>,
    request_id: String,
    model: String,
    messages: serde_json::Value,
    thinking: bool,
    tools: Option<serde_json::Value>,
) -> Result<(), String> {
    if !is_valid_model_id(&model) {
        let _ = app.emit(
            "openrouter://error",
            StreamErrorEvent {
                request_id: request_id.clone(),
                code: "INVALID_MODEL".into(),
                message: "Invalid model identifier".into(),
            },
        );
        return Err("INVALID_MODEL".into());
    }

    let key = match read_key(&app, "openrouter_key") {
        Some(k) => k,
        None => {
            let _ = app.emit(
                "openrouter://error",
                StreamErrorEvent {
                    request_id: request_id.clone(),
                    code: "OPENROUTER_KEY_MISSING".into(),
                    message: "API key not configured".into(),
                },
            );
            return Err("OPENROUTER_KEY_MISSING".into());
        }
    };

    let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
    {
        let mut map = registry.0.lock().map_err(|e| e.to_string())?;
        map.insert(request_id.clone(), cancel_tx);
    }

    let app_clone = app.clone();
    let request_id_clone = request_id.clone();

    tauri::async_runtime::spawn(async move {
        let start = Instant::now();
        let result = run_openrouter_stream(
            &app_clone,
            &request_id_clone,
            &key,
            &model,
            messages,
            thinking,
            tools,
            cancel_rx,
        )
        .await;

        let registry: State<RequestRegistry> = app_clone.state();
        if let Ok(mut map) = registry.0.lock() {
            map.remove(&request_id_clone);
        }

        match result {
            Ok((completion_tokens,)) => {
                let duration_secs = start.elapsed().as_secs_f64();
                let _ = app_clone.emit(
                    "openrouter://done",
                    StreamDoneEvent {
                        request_id: request_id_clone,
                        model,
                        completion_tokens,
                        duration_secs,
                    },
                );
            }
            Err(StreamError::Cancelled) => {
                // nothing to emit: cancellation comes from the frontend
            }
            Err(StreamError::ToolCall) => {
                // nothing to emit: frontend handles tool execution via openrouter://tool_call event
            }
            Err(StreamError::Failed { code, message }) => {
                let _ = app_clone.emit(
                    "openrouter://error",
                    StreamErrorEvent {
                        request_id: request_id_clone,
                        code,
                        message,
                    },
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
async fn openrouter_stream_chat(
    app: AppHandle,
    registry: State<'_, RequestRegistry>,
    request_id: String,
    model: String,
    system_prompt: String,
    user_message: String,
) -> Result<(), String> {
    let messages = serde_json::json!([
        { "role": "system", "content": system_prompt },
        { "role": "user", "content": user_message }
    ]);
    spawn_openrouter_stream(app, registry, request_id, model, messages, false, None)
}

#[tauri::command]
async fn openrouter_stream_messages(
    app: AppHandle,
    registry: State<'_, RequestRegistry>,
    request_id: String,
    model: String,
    messages: Vec<ChatMessageInput>,
    thinking: Option<bool>,
    tools: Option<serde_json::Value>,
) -> Result<(), String> {
    let messages_json: Vec<serde_json::Value> = messages
        .into_iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();
    spawn_openrouter_stream(
        app,
        registry,
        request_id,
        model,
        serde_json::Value::Array(messages_json),
        thinking.unwrap_or(false),
        tools,
    )
}

#[tauri::command]
fn openrouter_cancel(
    registry: State<'_, RequestRegistry>,
    request_id: String,
) -> Result<(), String> {
    let mut map = registry.0.lock().map_err(|e| e.to_string())?;
    if let Some(tx) = map.remove(&request_id) {
        let _ = tx.send(());
    }
    Ok(())
}

enum StreamError {
    Cancelled,
    ToolCall,
    Failed { code: String, message: String },
}

// Entrega as tool calls acumuladas da rodada; o front executa as tools e
// dispara a rodada seguinte.
fn emit_tool_calls(
    app: &AppHandle,
    request_id: &str,
    tool_calls: &std::collections::BTreeMap<u64, (String, String)>,
) {
    let items: Vec<ToolCallItem> = tool_calls
        .values()
        .filter(|(name, _)| !name.is_empty())
        .map(|(name, args)| ToolCallItem {
            tool_name: name.clone(),
            arguments_json: if args.is_empty() {
                "{}".to_string()
            } else {
                args.clone()
            },
        })
        .collect();
    let _ = app.emit(
        "openrouter://tool_call",
        StreamToolCallEvent {
            request_id: request_id.to_string(),
            tool_calls: items,
        },
    );
}

// Fallback: stream encerrado depois de tool calls sem finish_reason
// "tool_calls" (ex.: "length" ou conexão caída). Os argumentos podem ter sido
// cortados, então as tools só seguem se todos forem JSON válido; senão o turno
// termina com erro.
fn finish_tool_calls_fallback(
    app: &AppHandle,
    request_id: &str,
    tool_calls: &std::collections::BTreeMap<u64, (String, String)>,
) -> StreamError {
    let complete = tool_calls
        .values()
        .all(|(_, args)| args.is_empty() || serde_json::from_str::<serde_json::Value>(args).is_ok());
    if !complete {
        return StreamError::Failed {
            code: "TOOL_CALL_INCOMPLETE".into(),
            message: "The response was cut off while calling a tool. Try again.".into(),
        };
    }
    emit_tool_calls(app, request_id, tool_calls);
    StreamError::ToolCall
}

// Cliente do stream: sem timeout total, que mataria respostas longas. O
// read_timeout cobre a espera pelos cabeçalhos (servidor que aceita a conexão e
// não responde) e reinicia a cada leitura; é folgado porque modelos com
// reasoning demoram a mandar o primeiro byte. A inatividade entre pacotes é
// coberta pelo STREAM_CHUNK_TIMEOUT.
const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(180);

fn stream_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(STREAM_READ_TIMEOUT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

async fn run_openrouter_stream(
    app: &AppHandle,
    request_id: &str,
    key: &str,
    model: &str,
    messages: serde_json::Value,
    thinking: bool,
    tools: Option<serde_json::Value>,
    mut cancel_rx: oneshot::Receiver<()>,
) -> Result<(u64,), StreamError> {
    let mut body = serde_json::json!({
        "model": model,
        "stream": true,
        "messages": messages,
    });
    if thinking {
        body["reasoning"] = serde_json::json!({ "max_tokens": 8000 });
    }
    if let Some(t) = tools {
        body["tools"] = t;
        body["tool_choice"] = serde_json::json!("auto");
    }

    let client = stream_http_client();
    let send = client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(key)
        .header("Content-Type", "application/json")
        .header("HTTP-Referer", "https://monet.local")
        .header("X-Title", "Monet")
        .json(&body)
        .send();
    // O Stop vale também na espera pelos cabeçalhos (modelos com reasoning
    // podem levar minutos até o primeiro byte), não só durante o corpo.
    let resp = tokio::select! {
        _ = &mut cancel_rx => {
            return Err(StreamError::Cancelled);
        }
        r = send => r.map_err(|e| StreamError::Failed {
            code: "NETWORK_ERROR".into(),
            message: format!("Could not connect to OpenRouter: {}", e),
        })?,
    };

    let status = resp.status();
    if !status.is_success() {
        let body_text = resp.text().await.unwrap_or_default();
        eprintln!("OpenRouter stream {} body: {}", status, body_text);
        return Err(StreamError::Failed {
            code: "HTTP_ERROR".into(),
            message: format!("OpenRouter responded {}", status),
        });
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = sse::SseLineBuffer::default();
    let mut completion_tokens: u64 = 0;
    let mut tool_calls: std::collections::BTreeMap<u64, (String, String)> =
        std::collections::BTreeMap::new();
    // Rodada que virou tool call: o texto dela não é a resposta final (a
    // rodada seguinte responde), então o conteúdo deixa de ser emitido.
    let mut tool_call_started = false;

    loop {
        tokio::select! {
            _ = &mut cancel_rx => {
                return Err(StreamError::Cancelled);
            }
            next = timeout(STREAM_CHUNK_TIMEOUT, stream.next()) => {
                let bytes = match next {
                    Err(_) => {
                        return Err(StreamError::Failed {
                            code: "STREAM_TIMEOUT".into(),
                            message: "Timeout waiting for response".into(),
                        });
                    }
                    Ok(None) => break,
                    Ok(Some(Ok(b))) => b,
                    Ok(Some(Err(e))) => {
                        eprintln!("OpenRouter stream error: {}", e);
                        return Err(StreamError::Failed {
                            code: "STREAM_ERROR".into(),
                            message: "Connection interrupted".into(),
                        });
                    }
                };
                buffer.push(&bytes);

                while let Some(raw_line) = buffer.next_line() {
                    let line = raw_line.trim();
                    if line.is_empty() || line.starts_with(':') {
                        continue;
                    }
                    let data = match line.strip_prefix("data:") {
                        Some(d) => d.trim(),
                        None => continue,
                    };
                    if data == "[DONE]" {
                        if tool_call_started {
                            return Err(finish_tool_calls_fallback(app, request_id, &tool_calls));
                        }
                        return Ok((completion_tokens,));
                    }
                    let value: serde_json::Value = match serde_json::from_str(data) {
                        Ok(v) => v,
                        Err(_) => continue,
                    };
                    if let Some(err) = value.get("error") {
                        let message = err
                            .get("message")
                            .and_then(|m| m.as_str())
                            .unwrap_or("Unknown error")
                            .to_string();
                        return Err(StreamError::Failed {
                            code: "OPENROUTER_ERROR".into(),
                            message,
                        });
                    }
                    if let Some(ct) = value
                        .get("usage")
                        .and_then(|u| u.get("completion_tokens"))
                        .and_then(|v| v.as_u64())
                    {
                        completion_tokens = ct;
                    }
                    let delta = value
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("delta"));
                    if let Some(reasoning) = delta
                        .and_then(|d| d.get("reasoning").or_else(|| d.get("reasoning_content")))
                        .and_then(|r| r.as_str())
                    {
                        if !reasoning.is_empty() {
                            let _ = app.emit(
                                "openrouter://reasoning",
                                StreamReasoningEvent {
                                    request_id: request_id.to_string(),
                                    text: reasoning.to_string(),
                                },
                            );
                        }
                    }
                    if let Some(content) = delta
                        .and_then(|d| d.get("content"))
                        .and_then(|c| c.as_str())
                    {
                        if !content.is_empty() && !tool_call_started {
                            let _ = app.emit(
                                "openrouter://chunk",
                                StreamChunkEvent {
                                    request_id: request_id.to_string(),
                                    text: content.to_string(),
                                },
                            );
                        }
                    }
                    let finish_reason = value
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("finish_reason"))
                        .and_then(|f| f.as_str());
                    if let Some(delta_tool_calls) = delta
                        .and_then(|d| d.get("tool_calls"))
                        .and_then(|tc| tc.as_array())
                    {
                        if !tool_call_started && !delta_tool_calls.is_empty() {
                            tool_call_started = true;
                            let tool_name = delta_tool_calls[0]
                                .get("function")
                                .and_then(|f| f.get("name"))
                                .and_then(|n| n.as_str())
                                .unwrap_or("");
                            let _ = app.emit(
                                "openrouter://tool_call_started",
                                StreamToolCallStartedEvent {
                                    request_id: request_id.to_string(),
                                    tool_name: tool_name.to_string(),
                                },
                            );
                        }
                        for tool_call in delta_tool_calls {
                            let idx = tool_call
                                .get("index")
                                .and_then(|i| i.as_u64())
                                .unwrap_or(0);
                            let entry = tool_calls
                                .entry(idx)
                                .or_insert_with(|| (String::new(), String::new()));
                            if let Some(name) = tool_call
                                .get("function")
                                .and_then(|f| f.get("name"))
                                .and_then(|n| n.as_str())
                            {
                                if !name.is_empty() {
                                    entry.0 = name.to_string();
                                }
                            }
                            if let Some(args_chunk) = tool_call
                                .get("function")
                                .and_then(|f| f.get("arguments"))
                                .and_then(|a| a.as_str())
                            {
                                entry.1.push_str(args_chunk);
                            }
                        }
                    }
                    if finish_reason == Some("tool_calls") && !tool_calls.is_empty() {
                        emit_tool_calls(app, request_id, &tool_calls);
                        return Err(StreamError::ToolCall);
                    }
                }
            }
        }
    }

    // Stream encerrado sem finish_reason "tool_calls" depois de tool calls:
    // o conteúdo já foi suprimido, então as tools seguem se os argumentos
    // estiverem completos.
    if tool_call_started {
        return Err(finish_tool_calls_fallback(app, request_id, &tool_calls));
    }
    Ok((completion_tokens,))
}

// Antes do install: no Windows o plugin do updater sai do processo
// (std::process::exit) sem o RunEvent::Exit, então o shutdown do Mincer
// roda aqui. A gravação vira item, e o job volta à frente da fila.
#[tauri::command]
async fn mincer_prepare_update(app: AppHandle) -> Result<(), String> {
    mincer::shutdown(&app);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "create_initial_tables",
            sql: "
            CREATE TABLE IF NOT EXISTS notebooks (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                notebook_id TEXT,
                title TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_notes_notebook ON notes(notebook_id);
            CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
            CREATE TABLE IF NOT EXISTS rag_chunks (
                id TEXT PRIMARY KEY,
                note_id TEXT,
                source_name TEXT NOT NULL,
                content TEXT NOT NULL,
                embedding TEXT NOT NULL,
                chunk_index INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_rag_note ON rag_chunks(note_id);
            CREATE TABLE IF NOT EXISTS ai_responses (
                id TEXT PRIMARY KEY,
                note_id TEXT,
                command TEXT NOT NULL,
                query TEXT NOT NULL,
                response TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
        ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "ai_responses_model_status",
            sql: "
            ALTER TABLE ai_responses ADD COLUMN model TEXT NOT NULL DEFAULT '';
            ALTER TABLE ai_responses ADD COLUMN status TEXT NOT NULL DEFAULT 'completed';
            CREATE INDEX IF NOT EXISTS idx_ai_responses_note ON ai_responses(note_id);
        ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "ai_responses_command_id",
            sql: "
            ALTER TABLE ai_responses ADD COLUMN command_id TEXT;
            CREATE INDEX IF NOT EXISTS idx_ai_responses_cmd ON ai_responses(command_id);
        ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "documents_table",
            sql: "
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                notebook_id TEXT NOT NULL,
                name TEXT NOT NULL,
                original_path TEXT NOT NULL,
                mime TEXT NOT NULL,
                size INTEGER NOT NULL,
                status TEXT NOT NULL,
                error_message TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_documents_notebook ON documents(notebook_id);
            DROP TABLE IF EXISTS rag_chunks;
        ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "ai_responses_sources",
            sql: "ALTER TABLE ai_responses ADD COLUMN sources TEXT;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "documents_global_knowledge_base",
            // Base de Conhecimento global: remove vinculo notebook_id da tabela
            // documents e cria tabela de visibilidade por caderno. Dados antigos
            // sao descartados (sem usuarios reais).
            sql: "
            DELETE FROM documents;
            CREATE TABLE IF NOT EXISTS notebook_document_visibility (
                notebook_id TEXT NOT NULL,
                document_id TEXT NOT NULL,
                PRIMARY KEY (notebook_id, document_id),
                FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE,
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            );
            CREATE TABLE documents_new (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                original_path TEXT NOT NULL,
                mime TEXT NOT NULL,
                size INTEGER NOT NULL,
                status TEXT NOT NULL,
                error_message TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO documents_new SELECT id, name, original_path, mime, size, status, error_message, created_at, updated_at FROM documents;
            DROP TABLE documents;
            ALTER TABLE documents_new RENAME TO documents;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "move_visibility_table_to_docdb",
            sql: "DROP TABLE IF EXISTS notebook_document_visibility;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "notes_date_field",
            sql: "ALTER TABLE notes ADD COLUMN date TEXT;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "subjects_table_and_note_subject_id",
            sql: "
                CREATE TABLE IF NOT EXISTS subjects (
                    id TEXT PRIMARY KEY,
                    notebook_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_subjects_notebook ON subjects(notebook_id);
                ALTER TABLE notes ADD COLUMN subject_id TEXT;
                CREATE INDEX IF NOT EXISTS idx_notes_subject ON notes(subject_id);
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "watched_folders_support",
            sql: "
                ALTER TABLE documents ADD COLUMN type TEXT NOT NULL DEFAULT 'file';
                ALTER TABLE documents ADD COLUMN parent_folder_id TEXT;
                ALTER TABLE documents ADD COLUMN last_modified_ms INTEGER;
                ALTER TABLE documents ADD COLUMN is_external INTEGER NOT NULL DEFAULT 0;
                CREATE INDEX IF NOT EXISTS idx_documents_type_folder ON documents(type, parent_folder_id);
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "reminder_state",
            // Estado "ja disparado" dos lembretes (chips <reminder-chip> nas
            // notas diarias do Calendar). Fica fora do conteudo da nota para o
            // disparo nunca reescrever note.content.
            sql: "
                CREATE TABLE IF NOT EXISTS reminder_state (
                    id TEXT PRIMARY KEY,
                    note_id TEXT NOT NULL,
                    fired_at INTEGER NOT NULL
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "books_table",
            // Biblioteca de livros (PDF) do modo Library. Tabela de propriedade
            // EXCLUSIVA do frontend (tauri-plugin-sql), como notebooks/notes —
            // o backend Rust (books.rs) só mexe nos arquivos, nunca nesta tabela.
            sql: "
                CREATE TABLE IF NOT EXISTS books (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    author TEXT,
                    file_path TEXT NOT NULL,
                    total_pages INTEGER NOT NULL,
                    last_page INTEGER NOT NULL DEFAULT 1,
                    added_at INTEGER NOT NULL,
                    last_opened_at INTEGER
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "book_highlights_and_quotes",
            // Fase 2 do leitor: grifos (book_highlights) e citacoes copiadas
            // para cadernos (book_quotes). Propriedade EXCLUSIVA do frontend
            // (tauri-plugin-sql), como books/notebooks/notes — o backend nao
            // mexe nessas tabelas. A cascata em ON DELETE do book_id e
            // defesa em profundidade; a logica real vive em deleteBook
            // (storage/tauri.ts) e roda deleteHighlightsByBook +
            // deleteQuotesByBook antes do DELETE FROM books.
            sql: "
                CREATE TABLE IF NOT EXISTS book_highlights (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL,
                    page INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    color TEXT NOT NULL,
                    rects_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_book_highlights_book ON book_highlights(book_id);
                CREATE TABLE IF NOT EXISTS book_quotes (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL,
                    page INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    target_note_id TEXT,
                    created_at INTEGER NOT NULL,
                    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_book_quotes_book ON book_quotes(book_id);
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "book_zoom",
            // Fase 2 do leitor (continuacao): persistir o ultimo zoom por
            // livro. DEFAULT 1.0 garante retro-compatibilidade com livros
            // ja gravados (coluna adicionada em um ALTER TABLE). A tabela
            // `books` e de propriedade EXCLUSIVA do frontend
            // (tauri-plugin-sql), como books/notebooks/notes — o backend
            // nao mexe nesta tabela.
            sql: "
                ALTER TABLE books ADD COLUMN zoom REAL NOT NULL DEFAULT 1.0;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "documents_origin",
            // Distingue pastas de KB criadas automaticamente pela IA (watched-folder
            // de web research por chat-folder) das pastas/arquivos escolhidos
            // manualmente pelo usuário. Usado por documents_ensure_ai_folder,
            // documents_delete_watched_folder (deleção física do diretório) e pelo
            // KnowledgeBaseModal (badge "AI-generated").
            sql: "
                ALTER TABLE documents ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "books_epub_support",
            // Suporte a EPUB na MESMA tabela `books` (só ADD COLUMN, sem
            // rebuild): `format` discrimina os dois formatos, `cfi` guarda a
            // posição exata de retomada no EPUB e `locations_json` o cache do
            // `locations.save()` do epubjs. Em `book_highlights`, `cfi` é a
            // âncora real do grifo no EPUB — no PDF a âncora continua sendo
            // `page` + `rects_json`. O DEFAULT 'pdf' cobre os livros já
            // gravados. As duas tabelas são de propriedade EXCLUSIVA do
            // frontend (tauri-plugin-sql); o backend (books.rs) só mexe nos
            // arquivos.
            sql: "
                ALTER TABLE books ADD COLUMN format TEXT NOT NULL DEFAULT 'pdf';
                ALTER TABLE books ADD COLUMN cfi TEXT;
                ALTER TABLE books ADD COLUMN locations_json TEXT;
                ALTER TABLE book_highlights ADD COLUMN cfi TEXT;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "tasks",
            // Tasks e projetos de tasks. Tabelas de propriedade EXCLUSIVA do
            // frontend (tauri-plugin-sql); o backend nao mexe nelas. O
            // storage (ensureTasksTables em storage/tauri.ts) replica este SQL
            // de forma idempotente por causa do historico de migrations
            // travadas em producao (v11). Sem FK: a task sobrevive a nota.
            sql: "
                CREATE TABLE IF NOT EXISTS task_projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    color TEXT,
                    notebook_id TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'todo',
                    project_id TEXT,
                    due_date TEXT,
                    description TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    completed_at INTEGER,
                    source_note_id TEXT,
                    reschedule_count INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
                CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
                CREATE INDEX IF NOT EXISTS idx_tasks_source_note ON tasks(source_note_id);
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "notebook_tasks",
            // Projeto de task passa a ser um caderno: a task referencia o
            // caderno (notebook_id) e a nota-corpo (note_id). As tabelas da v17
            // (pre-lancamento, sem dados a preservar) sao descartadas; a nova
            // tabela tem outro nome para que esta migration nunca apague dados
            // gravados pelo ensureTasksTables (storage/tauri.ts), que replica
            // este SQL de forma idempotente.
            sql: "
                DROP TABLE IF EXISTS task_projects;
                DROP TABLE IF EXISTS tasks;
                CREATE TABLE IF NOT EXISTS notebook_tasks (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'todo',
                    notebook_id TEXT NOT NULL,
                    note_id TEXT,
                    due_date TEXT,
                    description TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    completed_at INTEGER,
                    source_note_id TEXT,
                    reschedule_count INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_notebook_tasks_notebook ON notebook_tasks(notebook_id);
                CREATE INDEX IF NOT EXISTS idx_notebook_tasks_source_note ON notebook_tasks(source_note_id);
            ",
            kind: MigrationKind::Up,
        },
        // Colunas posteriores de notebook_tasks sao adicionadas por
        // ensureTasksTables (storage/tauri.ts) — ALTER TABLE nao e idempotente
        // e as migrations nao rodam no DB de producao (checksum v11).
    ];

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_window(app, "main");
        }))
        .manage(RequestRegistry(Mutex::new(HashMap::new())))
        .manage(mincer::MincerJobs::default())
        .manage(mincer::MincerRecording::default())
        .manage(speech::SpeechRequests::default())
        // Foco em qualquer janela (main, assistant, keep): rescan das pastas
        // monitoradas, no máximo a cada 60 s.
        .on_window_event(|window, event| {
            if let WindowEvent::Focused(true) = event {
                documents::rescan_on_focus(window.app_handle());
            }
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
            }

            // ─── Atalho global Ctrl+M → toggle da janela assistant ─────────
            // Falha de registro (ex.: atalho ja em uso) nao deve crashar o startup.
            // Registrado antes do tray: o menu só mostra o atalho que funciona.
            let (ctrl_m_ok, ctrl_k_ok) = {
                use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
                let ctrl_m = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyM);
                let ctrl_m_ok = match app.global_shortcut().register(ctrl_m) {
                    Ok(()) => true,
                    Err(err) => {
                        eprintln!("failed to register Ctrl+M global shortcut: {err}");
                        false
                    }
                };
                // Ctrl+K → toggle da janela keep (nota do dia). Mesmo
                // tratamento tolerante a falha do Ctrl+M.
                let ctrl_k = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyK);
                let ctrl_k_ok = match app.global_shortcut().register(ctrl_k) {
                    Ok(()) => true,
                    Err(err) => {
                        eprintln!("failed to register Ctrl+K global shortcut: {err}");
                        false
                    }
                };
                (ctrl_m_ok, ctrl_k_ok)
            };

            // ─── System tray ───────────────────────────────────────────────
            let open_item = MenuItemBuilder::with_id("open", "Open").build(app)?;
            // As janelas dos atalhos globais, com o atalho no rótulo.
            let keep_label = if ctrl_k_ok { "Daily note (Ctrl+K)" } else { "Daily note" };
            let keep_item = MenuItemBuilder::with_id("keep", keep_label).build(app)?;
            let assistant_label = if ctrl_m_ok { "Assistant (Ctrl+M)" } else { "Assistant" };
            let assistant_item = MenuItemBuilder::with_id("assistant", assistant_label).build(app)?;
            let mincer_stop_item = MenuItemBuilder::with_id(mincer::TRAY_STOP_ID, "Stop recording and process")
                .enabled(false)
                .build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&open_item, &keep_item, &assistant_item, &mincer_stop_item])
                .separator()
                .items(&[&quit_item])
                .build()?;
            app.manage(mincer::MincerTrayStop(mincer_stop_item));
            let mut tray_builder = TrayIconBuilder::with_id(mincer::TRAY_ID)
                .tooltip("Monet")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_and_focus_window(app, "main"),
                    "keep" => toggle_keep_window(app),
                    "assistant" => toggle_assistant_window(app),
                    mincer::TRAY_STOP_ID => mincer::stop_recording_from_outside(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_and_focus_window(tray.app_handle(), "main");
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // ─── X sempre esconde a main na bandeja (nunca encerra) ────────
            if let Some(main_window) = app.get_webview_window("main") {
                let win = main_window.clone();
                main_window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win.hide();
                    }
                });
            }

            let vec_db = vec_db::init(&app.handle())
                .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(vec_db);
            app.manage(documents::DocDb::new());

            // Em sequência: o cleanup não pode ver como "interrompido" um
            // documento que o scan acabou de marcar 'indexing'.
            let startup_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                documents::cleanup_stuck_indexing(startup_handle.clone()).await;
                mincer::on_startup(startup_handle.clone()).await;
                documents::rescan_watched_folders_on_startup(startup_handle).await;
            });

            Ok(())
        })
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    use tauri_plugin_global_shortcut::{Code, Modifiers, ShortcutState};
                    let ctrl_m = tauri_plugin_global_shortcut::Shortcut::new(
                        Some(Modifiers::CONTROL),
                        Code::KeyM,
                    );
                    let ctrl_k = tauri_plugin_global_shortcut::Shortcut::new(
                        Some(Modifiers::CONTROL),
                        Code::KeyK,
                    );
                    if shortcut == &ctrl_m && event.state() == ShortcutState::Pressed {
                        toggle_assistant_window(app);
                    }
                    if shortcut == &ctrl_k && event.state() == ShortcutState::Pressed {
                        toggle_keep_window(app);
                    }
                    if shortcut == &mincer::stop_shortcut() && event.state() == ShortcutState::Pressed {
                        mincer::stop_recording_from_outside(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:monet.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            save_openrouter_key,
            has_openrouter_key,
            clear_openrouter_key,
            openrouter_key_info,
            save_tavily_key,
            has_tavily_key,
            clear_tavily_key,
            get_tavily_key,
            save_openalex_key,
            has_openalex_key,
            clear_openalex_key,
            get_openalex_key,
            openrouter_list_models,
            openrouter_stream_chat,
            openrouter_stream_messages,
            openrouter_cancel,
            deep_research_generate_sub_queries,
            librarian_triage,
            librarian_judge,
            librarian_academic_query,
            librarian_academic_relevance,
            radar_plan_queries,
            deep_research_rerank,
            web_search_route,
            extract_pdf_text,
            save_chat_doc,
            read_chat_doc,
            delete_chat_doc,
            export_markdown,
            export_csv,
            open_main_window,
            open_note_in_main,
            open_task_in_main,
            documents::documents_upload_global,
            documents::documents_reindex,
            documents::documents_index_outdated_count,
            documents::documents_reindex_outdated,
            documents::documents_delete,
            documents::documents_open_file,
            documents::documents_list_global,
            documents::documents_set_folder_alias,
            documents::document_sets_list,
            documents::document_sets_save,
            documents::document_sets_rename,
            documents::document_sets_delete,
            ocr::ocr_cached,
            ocr::ocr_image,
            screenshot::capture_screen_without_assistant,
            documents::documents_set_notebook_visibility,
            documents::documents_replace_notebook_visibility,
            documents::documents_get_notebook_visible_ids,
            documents::documents_get_notebooks_with_visible_docs,
            documents::documents_list_visibility,
            documents::documents_search_by_ids,
            documents::documents_resolve_searchable_ids,
            rag::rag_retrieve,
            rag::rag_get_chunks,
            documents::documents_pick_files,
            documents::documents_pick_folder,
            documents::documents_add_watched_folder,
            documents::documents_scan_watched_folder,
            documents::documents_rescan_all_watched_folders,
            documents::documents_last_folders_check,
            documents::documents_delete_watched_folder,
            documents::documents_ensure_ai_folder,
            documents::documents_write_ai_source_file,
            documents::librarian_fetch_and_save_pdf,
            documents::notes_index_upsert,
            documents::notes_index_delete,
            documents::notes_index_remove_notebook,
            documents::notes_index_set_notebook_enabled,
            documents::notes_index_get_disabled_notebooks,
            documents::notes_index_list_state,
            documents::embed_text,
            books::books_import_file,
            books::books_read_file,
            books::books_delete_file,
            books::books_download_pdf,
            docs_folder::docs_tree,
            docs_folder::docs_read_file,
            docs_folder::docs_watch_start,
            docs_folder::docs_watch_stop,
            mincer::mincer_list,
            mincer::mincer_get,
            mincer::mincer_start,
            mincer::mincer_resume,
            mincer::mincer_cancel,
            mincer::mincer_regenerate_summary,
            mincer::mincer_rename,
            mincer::mincer_delete,
            mincer::mincer_active_job,
            mincer::mincer_list_transcription_models,
            mincer::mincer_mark_seen,
            mincer::mincer_mark_sent_to_notebook,
            mincer::mincer_pick_files,
            mincer::mincer_save_files,
            mincer::mincer_record_start,
            mincer::mincer_record_stop,
            mincer::mincer_record_extend,
            mincer::mincer_record_discard,
            mincer::mincer_record_status,
            mincer::mincer_record_set_title,
            mincer::mincer_record_devices,
            mincer::study::video_study_start,
            mincer::study::video_study_list,
            mincer::study::video_study_retry,
            mincer::ytdlp::ytdlp_status,
            mincer::ytdlp::ytdlp_update,
            mincer::ytdlp::ytdlp_use_bundled,
            speech::tts_catalog,
            speech::tts_speak,
            speech::tts_cancel,
            speech::tts_clear_book,
            speech::tts_clear_all,
            speech::tts_cache_size,
            speech::tts_usage,
            mincer_prepare_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                mincer::shutdown(app_handle);
            }
        });
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    fn read(relative: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    /// Itens da lista que começa em `opening` e vai até o primeiro `]`.
    fn list_items<'a>(source: &'a str, opening: &str) -> BTreeSet<&'a str> {
        let start = source.find(opening).expect(opening) + opening.len();
        let end = start + source[start..].find(']').expect("list without `]`");
        source[start..end]
            .split(',')
            .map(|item| item.trim().trim_matches('"'))
            .filter(|item| !item.is_empty())
            .collect()
    }

    // O Tauri recusa todo comando do app fora de permissions/app-commands.toml:
    // um comando que entre só no generate_handler! compila e falha ao ser chamado.
    #[test]
    fn app_commands_match_acl_permission() {
        let lib = read("src/lib.rs");
        let handler: BTreeSet<&str> = list_items(&lib, "generate_handler![")
            .into_iter()
            .map(|path| path.rsplit("::").next().unwrap())
            .collect();
        let permission = read("permissions/app-commands.toml");
        let allowed = list_items(&permission, "commands.allow = [");

        let missing: Vec<_> = handler.difference(&allowed).collect();
        assert!(
            missing.is_empty(),
            "in generate_handler! but not in permissions/app-commands.toml: {missing:?}"
        );
        let unknown: Vec<_> = allowed.difference(&handler).collect();
        assert!(
            unknown.is_empty(),
            "in permissions/app-commands.toml but not in generate_handler!: {unknown:?}"
        );

        let capability: serde_json::Value =
            serde_json::from_str(&read("capabilities/default.json")).unwrap();
        let granted = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p == "allow-app-commands");
        assert!(granted, "capabilities/default.json does not list allow-app-commands");
    }
}
