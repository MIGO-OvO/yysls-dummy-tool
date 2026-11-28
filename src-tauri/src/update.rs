use crate::{model::Result, store::err};
use reqwest::{header::ACCEPT, Client, RequestBuilder, Response, StatusCode};
use semver::Version;
use serde::Deserialize;
use serde_json::json;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://api.github.com/repos/MIGO-OvO/yysls-dummy-tool/releases";
const DOWNLOAD_PREFIX: &str = "https://github.com/MIGO-OvO/yysls-dummy-tool/releases/download/";
const API_VERSION: &str = "2022-11-28";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

fn newer_version(tag: &str, current: &Version) -> Result<Option<Version>> {
    let version = tag
        .strip_prefix('v')
        .and_then(|value| Version::parse(value).ok())
        .filter(|version| version.pre.is_empty() && version.build.is_empty())
        .ok_or_else(|| format!("GitHub Release 标签 {tag} 无法用作正式版本号"))?;
    Ok((version > *current).then_some(version))
}

impl Release {
    fn asset_url(&self, name: &str) -> Result<String> {
        let asset = self
            .assets
            .iter()
            .find(|asset| asset.name == name)
            .ok_or_else(|| format!("GitHub Release {} 缺少 {name}", self.tag_name))?;
        if !asset.browser_download_url.starts_with(DOWNLOAD_PREFIX) {
            return Err(format!("GitHub Release {} 的 {name} 下载地址异常", self.tag_name));
        }
        Ok(asset.browser_download_url.clone())
    }
}

async fn request(builder: RequestBuilder, accept: Option<&'static str>) -> Result<Response> {
    let builder = match accept {
        Some(value) => builder
            .header(ACCEPT, value)
            .header("X-GitHub-Api-Version", API_VERSION),
        None => builder,
    };
    let response = builder
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，请检查网络后重试")?;
    match response.status() {
        status if status.is_success() => Ok(response),
        StatusCode::NOT_FOUND => Err("尚未找到可用的 GitHub 正式发行版".into()),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
            Err("GitHub 接口请求频率受限，请稍后再试".into())
        }
        status => Err(format!("GitHub 请求失败（{status}）")),
    }
}

pub(crate) async fn latest(app: &AppHandle) -> Result<Option<Update>> {
    let client = Client::builder()
        .https_only(true)
        .user_agent("yysls-dummy-tool")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(err)?;
    let release: Release = request(
        client.get(format!("{RELEASES}/latest")),
        Some("application/vnd.github+json"),
    )
    .await?
    .json()
    .await
    .map_err(|_| "无法读取 GitHub Release 数据")?;
    let Some(version) = newer_version(&release.tag_name, &app.package_info().version)? else {
        return Ok(None);
    };

    let name = format!("yysls-dummy-tool-{version}-windows-x64-setup.exe");
    let url = release.asset_url(&name)?;
    let signature = request(client.get(release.asset_url(&format!("{name}.sig"))?), None)
        .await?
        .text()
        .await
        .map_err(|_| "无法读取更新签名")?;

    app.updater_builder()
        .configure_client(|builder| builder.https_only(true))
        .timeout(Duration::from_secs(180))
        .build()
        .and_then(|updater| {
            updater.restore_update(json!({
                "version": version.to_string(), "url": url, "signature": signature.trim()
            }))
        })
        .map_err(err)
}

#[tauri::command]
pub(crate) async fn check_update(app: AppHandle) -> Result<Option<String>> {
    Ok(latest(&app).await?.map(|update| update.version))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_release_tags_use_semver_order() {
        let current = Version::new(0, 1, 4);
        assert_eq!(
            newer_version("v0.1.10", &current).unwrap(),
            Some(Version::new(0, 1, 10))
        );
        assert_eq!(newer_version("v0.1.4", &current).unwrap(), None);
        assert_eq!(newer_version("v0.1.3", &current).unwrap(), None);
        assert!(newer_version("v0.2.0-rc.1", &current).is_err());
        assert!(newer_version("latest", &current).is_err());
    }
}
