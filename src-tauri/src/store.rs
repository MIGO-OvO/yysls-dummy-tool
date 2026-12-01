use crate::{
    model::*,
    recording::RecordingSession,
    results::*,
    screenshot::{ImageInfo, ImageSummary},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};
use std::path::Path;

pub struct Store(Connection);
pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path).map_err(err)?;
        conn.execute_batch("PRAGMA journal_mode=WAL;
          CREATE TABLE IF NOT EXISTS entries(kind TEXT NOT NULL,id TEXT NOT NULL,changed TEXT NOT NULL,
              body TEXT NOT NULL,PRIMARY KEY(kind,id));
          CREATE TABLE IF NOT EXISTS screenshots(id TEXT PRIMARY KEY,info TEXT NOT NULL,png BLOB NOT NULL);
          PRAGMA user_version=1;").map_err(err)?;
        Ok(Self(conn))
    }
    pub fn put<T: Serialize>(&self, kind: &str, id: &str, value: &T) -> Result<()> {
        self.0
            .execute(
                "INSERT INTO entries VALUES(?1,?2,?3,?4)
            ON CONFLICT(kind,id) DO UPDATE SET changed=excluded.changed,body=excluded.body",
                params![kind, id, now(), serde_json::to_string(value).map_err(err)?],
            )
            .map_err(err)?;
        Ok(())
    }
    pub fn insert<T: Serialize>(&self, kind: &str, id: &str, value: &T) -> Result<()> {
        self.0
            .execute(
                "INSERT INTO entries VALUES(?1,?2,?3,?4)",
                params![kind, id, now(), serde_json::to_string(value).map_err(err)?],
            )
            .map_err(err)?;
        Ok(())
    }
    pub fn get<T: DeserializeOwned>(&self, kind: &str, id: &str) -> Result<Option<T>> {
        let item: Option<String> = self
            .0
            .query_row(
                "SELECT body FROM entries WHERE kind=?1 AND id=?2",
                params![kind, id],
                |row| row.get(0),
            )
            .optional()
            .map_err(err)?;
        item.map(|s| serde_json::from_str(&s).map_err(err))
            .transpose()
    }
    pub fn remove(&self, kind: &str, id: &str) -> Result<()> {
        self.0
            .execute(
                "DELETE FROM entries WHERE kind=?1 AND id=?2",
                params![kind, id],
            )
            .map_err(err)?;
        Ok(())
    }
    pub fn list<T: DeserializeOwned>(&self, kind: &str) -> Result<Vec<T>> {
        let mut query = self
            .0
            .prepare("SELECT body FROM entries WHERE kind=?1 ORDER BY changed DESC,rowid DESC")
            .map_err(err)?;
        let rows = query
            .query_map([kind], |row| row.get::<_, String>(0))
            .map_err(err)?;
        rows.map(|row| serde_json::from_str(&row.map_err(err)?).map_err(err))
            .collect()
    }
    pub fn workspace(&self) -> Result<serde_json::Map<String, serde_json::Value>> {
        let mut query = self
            .0
            .prepare("SELECT id,body FROM entries WHERE kind='workspace_v1'")
            .map_err(err)?;
        let rows = query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(err)?;
        rows.map(|row| {
            let (key, body) = row.map_err(err)?;
            Ok((key, serde_json::from_str(&body).map_err(err)?))
        })
        .collect()
    }
    pub fn project(&self, mut project: Project) -> Result<Project> {
        validate_editable(&project)?;
        if let Some(old) = self.get::<Project>("project", &project.id)? {
            project.created_at = old.created_at;
        } else {
            project.created_at = now();
        }
        project.updated_at = now();
        self.put("project", &project.id, &project)?;
        Ok(project)
    }
    pub fn recording(&self, id: &str) -> Result<RecordingSession> {
        self.get("recording", id)?
            .ok_or_else(|| "找不到录制".into())
    }
    pub fn update_result(&self, id: &str, settlement: Settlement) -> Result<TestRun> {
        settlement.validate()?;
        if let Some(image) = &settlement.image_id {
            self.image(image)?;
        }
        let mut run: TestRun = self.get("run", id)?.ok_or("找不到测试轮次")?;
        run.settlement = Some(settlement);
        run.updated_at = now();
        self.put("run", id, &run)?;
        Ok(run)
    }
    pub fn update_run_markers(&self, id: &str, markers: Vec<IssueMarker>) -> Result<TestRun> {
        if markers.len() > 200 || markers.iter().any(|m| m.id.is_empty() || m.at_us < 0) {
            return Err("问题点标记数量超限或时间戳无效".into());
        }
        let mut run: TestRun = self.get("run", id)?.ok_or("找不到测试轮次")?;
        run.markers = markers;
        run.updated_at = now();
        self.put("run", id, &run)?;
        Ok(run)
    }
    pub fn add_image(&self, info: &ImageInfo, png: &[u8]) -> Result<()> {
        self.0
            .execute(
                "INSERT INTO screenshots VALUES(?1,?2,?3)",
                params![info.id, serde_json::to_string(info).map_err(err)?, png],
            )
            .map_err(err)?;
        Ok(())
    }
    pub fn images(&self) -> Result<Vec<ImageSummary>> {
        let mut query = self
            .0
            .prepare(
                "SELECT s.info,length(s.png),e.body FROM screenshots s
                LEFT JOIN entries e ON e.kind='image_ocr' AND e.id=s.id ORDER BY s.rowid DESC",
            )
            .map_err(err)?;
        let rows = query
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u64>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .map_err(err)?;
        rows.map(|row| {
            let (info, bytes, body) = row.map_err(err)?;
            Ok(ImageSummary {
                info: serde_json::from_str(&info).map_err(err)?,
                bytes,
                reading: body
                    .map(|text| serde_json::from_str(&text))
                    .transpose()
                    .map_err(err)?
                    .unwrap_or_default(),
            })
        })
        .collect()
    }
    pub fn image(&self, id: &str) -> Result<(ImageInfo, Vec<u8>)> {
        let (meta, png): (String, Vec<u8>) = self
            .0
            .query_row("SELECT info,png FROM screenshots WHERE id=?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()
            .map_err(err)?
            .ok_or("找不到截图")?;
        Ok((serde_json::from_str(&meta).map_err(err)?, png))
    }
    pub fn remove_image(&self, id: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM screenshots WHERE id=?1", [id])
            .map_err(err)?;
        self.remove("image_ocr", id)?;
        Ok(())
    }
}
