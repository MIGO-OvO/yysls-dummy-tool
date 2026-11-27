use crate::{model::Result, store::err};
use reqwest::{
    header::{HeaderValue, ACCEPT, AUTHORIZATION},
    Client, RequestBuilder, Response, StatusCode,
};
use semver::Version;
use serde::Deserialize;
use serde_json::json;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://api.github.com/repos/MIGO-OvO/yysls-dummy-tool/releases";
const API_VERSION: &str = "2022-11-28";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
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
        Ok(format!("{RELEASES}/assets/{}", asset.id))
    }
}

async fn request(
    builder: RequestBuilder,
    authorization: &HeaderValue,
    accept: &'static str,
) -> Result<Response> {
    let response = builder
        .header(AUTHORIZATION, authorization.clone())
        .header(ACCEPT, accept)
        .header("X-GitHub-Api-Version", API_VERSION)
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，请检查网络后重试")?;
    match response.status() {
        status if status.is_success() => Ok(response),
        StatusCode::UNAUTHORIZED | StatusCode::NOT_FOUND => {
            Err("无法读取 GitHub Release，请检查令牌及仓库访问权限".into())
        }
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
            Err("GitHub 拒绝了请求，请检查令牌权限或稍后重试".into())
        }
        status => Err(format!("GitHub 请求失败（{status}）")),
    }
}

pub(crate) async fn latest(app: &AppHandle, token: &str) -> Result<Option<Update>> {
    let token = token.trim();
    if token.is_empty() {
        return Err("请输入 GitHub 只读令牌".into());
    }
    let mut authorization =
        HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| "GitHub 令牌格式无效")?;
    authorization.set_sensitive(true);
    let client = Client::builder()
        .https_only(true)
        .user_agent("yysls-dummy-tool")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(err)?;
    let release: Release = request(
        client.get(format!("{RELEASES}/latest")),
        &authorization,
        "application/vnd.github+json",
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
    let signature = request(
        client.get(release.asset_url(&format!("{name}.sig"))?),
        &authorization,
        "application/octet-stream",
    )
    .await?
    .text()
    .await
    .map_err(|_| "无法读取更新签名")?;

    app.updater_builder()
        .header(AUTHORIZATION, authorization)
        .and_then(|builder| builder.header("X-GitHub-Api-Version", API_VERSION))
        .map_err(err)?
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
pub(crate) async fn check_update(app: AppHandle, token: String) -> Result<Option<String>> {
    Ok(latest(&app, &token).await?.map(|update| update.version))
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
