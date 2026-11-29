pub use crate::prelude::*;

/// A video the workspace asked its video provider for, and where it stands: a durable job, which ends with a file of the media library or a reason.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct VideoGeneration {
    /// The video's shape, as asked.
    pub aspect: ImageAspect,
    /// When the video was asked for, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The length asked for, in seconds, or null when the provider picks.
    #[serde(rename = "durationSeconds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<i64>,
    /// When it ended, in UTC (ISO 8601), once `succeeded` or `failed`; null before.
    #[serde(rename = "finishedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub finished_at: Option<DateTime<FixedOffset>>,
    /// The video job's id.
    #[serde(default)]
    pub id: String,
    /// The id of the image of the media library it started from, or null.
    #[serde(rename = "imageMediaId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_media_id: Option<String>,
    /// The id of the video in the media library, once `succeeded`; null before, and when it failed.
    #[serde(rename = "mediaId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_id: Option<String>,
    /// Why it failed, once `failed`; null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<VideoFailureReason>,
    /// When the provider was asked, in UTC (ISO 8601), once `running`; null while `queued`.
    #[serde(rename = "startedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub started_at: Option<DateTime<FixedOffset>>,
    /// Where the video stands.
    pub status: VideoGenerationStatus,
}

impl VideoGeneration {
    pub fn builder() -> VideoGenerationBuilder {
        <VideoGenerationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct VideoGenerationBuilder {
    aspect: Option<ImageAspect>,
    created_at: Option<DateTime<FixedOffset>>,
    duration_seconds: Option<i64>,
    finished_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    image_media_id: Option<String>,
    media_id: Option<String>,
    reason: Option<VideoFailureReason>,
    started_at: Option<DateTime<FixedOffset>>,
    status: Option<VideoGenerationStatus>,
}

impl VideoGenerationBuilder {
    pub fn aspect(mut self, value: ImageAspect) -> Self {
        self.aspect = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn duration_seconds(mut self, value: i64) -> Self {
        self.duration_seconds = Some(value);
        self
    }

    pub fn finished_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.finished_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn image_media_id(mut self, value: impl Into<String>) -> Self {
        self.image_media_id = Some(value.into());
        self
    }

    pub fn media_id(mut self, value: impl Into<String>) -> Self {
        self.media_id = Some(value.into());
        self
    }

    pub fn reason(mut self, value: VideoFailureReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn started_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.started_at = Some(value);
        self
    }

    pub fn status(mut self, value: VideoGenerationStatus) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`VideoGeneration`].
    /// This method will fail if any of the following fields are not set:
    /// - [`aspect`](VideoGenerationBuilder::aspect)
    /// - [`created_at`](VideoGenerationBuilder::created_at)
    /// - [`id`](VideoGenerationBuilder::id)
    /// - [`status`](VideoGenerationBuilder::status)
    pub fn build(self) -> Result<VideoGeneration, BuildError> {
        Ok(VideoGeneration {
            aspect: self
                .aspect
                .ok_or_else(|| BuildError::missing_field("aspect"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            duration_seconds: self.duration_seconds,
            finished_at: self.finished_at,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            image_media_id: self.image_media_id,
            media_id: self.media_id,
            reason: self.reason,
            started_at: self.started_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
        })
    }
}
