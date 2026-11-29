// Atualizador do yt-dlp. O YouTube muda com frequência e a versão que vem com
// o Monet envelhece: a cópia atualizada fica em appData/sidecars e vale antes
// dela. O download é só do release oficial no GitHub, por https, e o arquivo
// só vai para o disco e só é executado depois de conferir com o SHA-256 do
// release. O hash vem do mesmo release que o binário: protege contra arquivo
// corrompido ou cortado, não contra um release adulterado na origem.
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use super::{jobs, sidecar};

const RELEASE_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
const BINARY_NAME: &str = "yt-dlp.exe";
const SUMS_NAME: &str = "SHA2-256SUMS";
const NEW_BINARY_NAME: &str = "yt-dlp.new.exe";
// O redirecionamento do download só segue para estes domínios e os subdomínios deles.
const ALLOWED_HOSTS: [&str; 2] = ["github.com", "githubusercontent.com"];
const MAX_REDIRECTS: usize = 10;
const MAX_SUMS_BYTES: u64 = 64 * 1024;
const MAX_BINARY_BYTES: u64 = 100 * 1024 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);
const VERSION_TIMEOUT: Duration = Duration::from_secs(30);

// Uma atualização por vez: duas escreveriam o mesmo arquivo novo, e uma
// poderia executar o que a outra ainda não conferiu.
static UPDATING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpStatus {
    // Vazio quando o binário falta ou não responde a `--version`.
    version: Option<String>,
    // O binário em uso é a cópia atualizada, não a que vem com o Monet.
    updated: bool,
}

fn sidecars_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("sidecars"))
        .map_err(|e| format!("app data dir unavailable: {}", e))
}

fn updated_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(sidecars_dir(app)?.join(BINARY_NAME))
}

// A cópia atualizada, se existe; senão a que vem com o Monet.
pub(crate) fn resolve(app: &AppHandle) -> Result<PathBuf, String> {
    match updated_path(app) {
        Ok(path) if path.exists() => Ok(path),
        _ => sidecar::resolve("yt-dlp"),
    }
}

// Só https, e só o GitHub.
fn allowed_url(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && ALLOWED_HOSTS
            .iter()
            .any(|allowed| host == *allowed || host.ends_with(&format!(".{}", allowed)))
}

// Hash do arquivo `name` no texto de SHA2-256SUMS: uma linha por arquivo,
// "<hash em hexadecimal>  <nome>".
fn expected_hash(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let file = parts.next()?;
        let valid = file == name
            && parts.next().is_none()
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit());
        valid.then(|| hash.to_ascii_lowercase())
    })
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{:02x}", byte))
        .collect()
}

// `yt-dlp --version` imprime a data do release, AAAA.MM.DD.
fn parse_version(output: &str) -> Option<String> {
    let version = output.trim();
    let parts: Vec<&str> = version.split('.').collect();
    let lengths = [4, 2, 2];
    let valid = parts.len() == lengths.len()
        && parts
            .iter()
            .zip(lengths)
            .all(|(part, length)| part.len() == length && part.bytes().all(|b| b.is_ascii_digit()));
    valid.then(|| version.to_string())
}

// Versão que o binário imprime; vazio quando ele não roda, demora demais ou
// imprime outra coisa.
async fn read_version(path: &Path) -> Option<String> {
    let mut cmd = sidecar::command(path);
    cmd.arg("--version");
    let output = tokio::time::timeout(VERSION_TIMEOUT, cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    parse_version(&String::from_utf8_lossy(&output.stdout))
}

async fn status(app: &AppHandle) -> YtDlpStatus {
    let version = match resolve(app) {
        Ok(path) => read_version(&path).await,
        Err(_) => None,
    };
    YtDlpStatus {
        version,
        updated: updated_path(app).is_ok_and(|path| path.exists()),
    }
}

fn download_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "The download took too long. Try again.".to_string()
    } else if e.is_redirect() {
        "The download was redirected to an address that isn't GitHub, so it was stopped.".to_string()
    } else {
        "Could not reach GitHub. Check your connection, then try again.".to_string()
    }
}

// Um arquivo do release mais recente, lido em pedaços: passou do teto, para na hora.
async fn download(client: &reqwest::Client, name: &str, limit: u64) -> Result<Vec<u8>, String> {
    let mut response = client
        .get(format!("{}{}", RELEASE_URL, name))
        .send()
        .await
        .map_err(download_error)?;
    if !response.status().is_success() {
        return Err(format!(
            "Could not download {}: GitHub answered {}.",
            name,
            response.status()
        ));
    }
    let too_large = || format!("{} is larger than expected, so it was not used.", name);
    if response.content_length().is_some_and(|length| length > limit) {
        return Err(too_large());
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(download_error)? {
        if (bytes.len() + chunk.len()) as u64 > limit {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

// O arquivo só vai para o disco depois de conferir com o hash do release.
fn save_checked(bytes: &[u8], expected: &str, path: &Path) -> Result<(), String> {
    if sha256_hex(bytes) != expected {
        return Err(
            "The downloaded yt-dlp doesn't match its checksum, so it was not used. Try again."
                .to_string(),
        );
    }
    fs::write(path, bytes).map_err(|e| format!("Could not save yt-dlp: {}", e))
}

// Baixa, confere e só então troca. Devolve a versão nova.
async fn install(fresh: &Path, target: &Path) -> Result<String, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if !allowed_url(attempt.url()) {
            attempt.error("redirect to an address that is not GitHub")
        } else {
            attempt.follow()
        }
    });
    let client = reqwest::Client::builder()
        .user_agent("Monet")
        .connect_timeout(Duration::from_secs(10))
        .timeout(DOWNLOAD_TIMEOUT)
        .redirect(policy)
        .build()
        .map_err(|e| format!("http client: {}", e))?;

    let sums = download(&client, SUMS_NAME, MAX_SUMS_BYTES).await?;
    let expected = expected_hash(&String::from_utf8_lossy(&sums), BINARY_NAME).ok_or_else(|| {
        format!(
            "The yt-dlp release has no checksum for {}, so nothing was downloaded.",
            BINARY_NAME
        )
    })?;
    let binary = download(&client, BINARY_NAME, MAX_BINARY_BYTES).await?;
    let path = fresh.to_path_buf();
    tokio::task::spawn_blocking(move || save_checked(&binary, &expected, &path))
        .await
        .map_err(|e| e.to_string())??;
    let version = read_version(fresh)
        .await
        .ok_or_else(|| "The downloaded yt-dlp didn't run, so it was not used.".to_string())?;
    fs::rename(fresh, target).map_err(|e| {
        format!(
            "Could not replace yt-dlp: {}. Try again when the Mincer is idle.",
            e
        )
    })?;
    Ok(version)
}

#[tauri::command]
pub async fn ytdlp_status(app: AppHandle) -> Result<YtDlpStatus, String> {
    Ok(status(&app).await)
}

// Só pelo clique em Settings › Mincer. Em qualquer falha o arquivo novo é
// apagado e a versão em uso fica como estava.
#[tauri::command]
pub async fn ytdlp_update(app: AppHandle) -> Result<YtDlpStatus, String> {
    if jobs::active_item_id(&app).is_some() {
        return Err("Wait for the current Mincer item to finish, then update.".to_string());
    }
    let _updating = UPDATING
        .try_lock()
        .map_err(|_| "yt-dlp is already being updated.".to_string())?;
    let dir = sidecars_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the yt-dlp folder: {}", e))?;
    let fresh = dir.join(NEW_BINARY_NAME);
    let installed = install(&fresh, &dir.join(BINARY_NAME)).await;
    if installed.is_err() {
        let _ = fs::remove_file(&fresh);
    }
    Ok(YtDlpStatus {
        version: Some(installed?),
        updated: true,
    })
}

// A volta, se uma versão nova quebrar: apaga a cópia atualizada.
#[tauri::command]
pub async fn ytdlp_use_bundled(app: AppHandle) -> Result<YtDlpStatus, String> {
    match fs::remove_file(updated_path(&app)?) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!(
                "Could not remove the updated yt-dlp: {}. Try again when the Mincer is idle.",
                e
            ))
        }
    }
    Ok(status(&app).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HASH_A: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const HASH_B: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    fn allowed(url: &str) -> bool {
        allowed_url(&reqwest::Url::parse(url).unwrap())
    }

    #[test]
    fn finds_the_hash_of_the_windows_binary_in_the_sums_file() {
        let sums = format!(
            "{a}  yt-dlp\n{b}  yt-dlp.exe\n{a}  yt-dlp_x86.exe\n{a}  yt-dlp.exe.sig\n",
            a = HASH_A,
            b = HASH_B
        );
        assert_eq!(expected_hash(&sums, "yt-dlp.exe").as_deref(), Some(HASH_B));
        assert_eq!(expected_hash(&sums, "yt-dlp").as_deref(), Some(HASH_A));
        // Fim de linha do Windows e hash em maiúsculas.
        let windows = format!("{}  yt-dlp.exe\r\n", HASH_B.to_uppercase());
        assert_eq!(expected_hash(&windows, "yt-dlp.exe").as_deref(), Some(HASH_B));
    }

    #[test]
    fn a_missing_or_malformed_line_gives_no_hash() {
        assert_eq!(expected_hash("", "yt-dlp.exe"), None);
        assert_eq!(expected_hash(&format!("{}  yt-dlp_x86.exe\n", HASH_A), "yt-dlp.exe"), None);
        // Hash curto, com caractere que não é hexadecimal, ou linha com mais um campo.
        assert_eq!(expected_hash("0123abcd  yt-dlp.exe\n", "yt-dlp.exe"), None);
        let not_hex = format!("{}g  yt-dlp.exe\n", &HASH_A[..63]);
        assert_eq!(expected_hash(&not_hex, "yt-dlp.exe"), None);
        let extra = format!("{}  yt-dlp.exe  extra\n", HASH_A);
        assert_eq!(expected_hash(&extra, "yt-dlp.exe"), None);
        assert_eq!(expected_hash("<html>Not Found</html>", "yt-dlp.exe"), None);
    }

    #[test]
    fn sha256_is_written_in_lowercase_hexadecimal() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn the_file_is_only_saved_when_the_hash_matches() {
        let dir = std::env::temp_dir().join(format!("monet-ytdlp-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(NEW_BINARY_NAME);
        let refused = save_checked(b"abc", HASH_A, &path);
        let exists_after_refusal = path.exists();
        let saved = save_checked(b"abc", &sha256_hex(b"abc"), &path);
        let content = fs::read(&path);
        let _ = fs::remove_dir_all(&dir);

        assert_eq!(
            refused.unwrap_err(),
            "The downloaded yt-dlp doesn't match its checksum, so it was not used. Try again."
        );
        assert!(!exists_after_refusal);
        assert!(saved.is_ok());
        assert_eq!(content.unwrap(), b"abc");
    }

    #[test]
    fn version_is_the_release_date() {
        assert_eq!(parse_version("2026.11.23\r\n").as_deref(), Some("2026.11.23"));
        assert_eq!(parse_version("2026.03.17").as_deref(), Some("2026.03.17"));
        for output in [
            "",
            "\n",
            "2026.11",
            "2026.11.23.1",
            "26.11.23",
            "2026.1.23",
            "2026-11-23",
            "v2026.11.23",
            "2026.11.2x",
            "yt-dlp 2026.11.23",
            "2026.11.23\nextra line",
            "Usage: yt-dlp [OPTIONS] URL",
        ] {
            assert_eq!(parse_version(output), None, "{output:?}");
        }
    }

    #[test]
    fn only_https_github_addresses_are_followed() {
        // Os dois endereços que o atualizador pede.
        assert!(allowed(&format!("{}{}", RELEASE_URL, SUMS_NAME)));
        assert!(allowed(&format!("{}{}", RELEASE_URL, BINARY_NAME)));
        for url in [
            "https://GitHub.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe",
            "https://objects.githubusercontent.com/release-asset/1",
            "https://release-assets.githubusercontent.com/release-asset/1",
            "https://githubusercontent.com/x",
        ] {
            assert!(allowed(url), "{url} should be followed");
        }
        for url in [
            "http://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
            "https://evilgithub.com/yt-dlp.exe",
            "https://github.com.example.org/yt-dlp.exe",
            "https://githubusercontent.com.example.org/yt-dlp.exe",
            "https://example.org/github.com/yt-dlp.exe",
            "https://127.0.0.1/yt-dlp.exe",
            "ftp://github.com/yt-dlp.exe",
        ] {
            assert!(!allowed(url), "{url} should be refused");
        }
    }
}
