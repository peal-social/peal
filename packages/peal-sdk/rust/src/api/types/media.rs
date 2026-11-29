pub use crate::prelude::*;

/// An image, a video, a document (a PDF) or an audio file of the workspace's media library.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Media {
    /// Whether AI made the file: an image, a video or a voice-over the writing assistant made, or a slide video made of such a file. The file is stored as the provider gave it, and Peal sets no platform's AI label on its own: set it in the post's options (YouTube `containsSyntheticMedia`, TikTok `aiGenerated`, X `madeWithAi`).
    #[serde(rename = "aiGenerated")]
    #[serde(default)]
    pub ai_generated: bool,
    /// What the file shows, for people who cannot see it, or null when it has no description.
    #[serde(rename = "altText")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_text: Option<String>,
    /// The file's size, in bytes.
    #[serde(rename = "byteSize")]
    #[serde(default)]
    pub byte_size: i64,
    /// A video's codec, or an audio file's, as ffprobe names it (`h264`, `hevc`, `mp3`). Null until the file is probed, and for images and documents.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    /// The file's content type.
    #[serde(rename = "contentType")]
    pub content_type: MediaContentType,
    /// When the media was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// An image's or a video's width and height as displayed. Null until the file is probed, and for documents and audio.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dimensions: Option<MediaDimensions>,
    /// A video's or an audio file's duration, in milliseconds. Null until the file is probed, and for images and documents.
    #[serde(rename = "durationMs")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    /// What the file was called where it came from: the name its upload gave, or the last segment of the address it was imported from. One line without control characters, 255 characters at most. Null for an image the assistant made, for an upload that gave none, and for files added before Peal kept names. Show it as text: a member wrote it.
    #[serde(rename = "fileName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    /// The media's id.
    #[serde(default)]
    pub id: String,
    /// What the file is.
    pub kind: MediaKind,
    /// How many pages a document has. Null until it is probed, when its bytes do not tell, and for other kinds.
    #[serde(rename = "pageCount")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_count: Option<i64>,
    /// Where the media is in its life: only `ready` media goes in posts.
    pub status: MediaStatus,
    /// When the media last changed, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
    /// An address the file can be read from for an hour, to show it. Ask for the media again for a fresh one. Null while the file is not stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

impl Media {
    pub fn builder() -> MediaBuilder {
        <MediaBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaBuilder {
    ai_generated: Option<bool>,
    alt_text: Option<String>,
    byte_size: Option<i64>,
    codec: Option<String>,
    content_type: Option<MediaContentType>,
    created_at: Option<DateTime<FixedOffset>>,
    dimensions: Option<MediaDimensions>,
    duration_ms: Option<i64>,
    file_name: Option<String>,
    id: Option<String>,
    kind: Option<MediaKind>,
    page_count: Option<i64>,
    status: Option<MediaStatus>,
    updated_at: Option<DateTime<FixedOffset>>,
    url: Option<String>,
}

impl MediaBuilder {
    pub fn ai_generated(mut self, value: bool) -> Self {
        self.ai_generated = Some(value);
        self
    }

    pub fn alt_text(mut self, value: impl Into<String>) -> Self {
        self.alt_text = Some(value.into());
        self
    }

    pub fn byte_size(mut self, value: i64) -> Self {
        self.byte_size = Some(value);
        self
    }

    pub fn codec(mut self, value: impl Into<String>) -> Self {
        self.codec = Some(value.into());
        self
    }

    pub fn content_type(mut self, value: MediaContentType) -> Self {
        self.content_type = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn dimensions(mut self, value: MediaDimensions) -> Self {
        self.dimensions = Some(value);
        self
    }

    pub fn duration_ms(mut self, value: i64) -> Self {
        self.duration_ms = Some(value);
        self
    }

    pub fn file_name(mut self, value: impl Into<String>) -> Self {
        self.file_name = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn kind(mut self, value: MediaKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn page_count(mut self, value: i64) -> Self {
        self.page_count = Some(value);
        self
    }

    pub fn status(mut self, value: MediaStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`Media`].
    /// This method will fail if any of the following fields are not set:
    /// - [`ai_generated`](MediaBuilder::ai_generated)
    /// - [`byte_size`](MediaBuilder::byte_size)
    /// - [`content_type`](MediaBuilder::content_type)
    /// - [`created_at`](MediaBuilder::created_at)
    /// - [`id`](MediaBuilder::id)
    /// - [`kind`](MediaBuilder::kind)
    /// - [`status`](MediaBuilder::status)
    /// - [`updated_at`](MediaBuilder::updated_at)
    pub fn build(self) -> Result<Media, BuildError> {
        Ok(Media {
            ai_generated: self
                .ai_generated
                .ok_or_else(|| BuildError::missing_field("ai_generated"))?,
            alt_text: self.alt_text,
            byte_size: self
                .byte_size
                .ok_or_else(|| BuildError::missing_field("byte_size"))?,
            codec: self.codec,
            content_type: self
                .content_type
                .ok_or_else(|| BuildError::missing_field("content_type"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            dimensions: self.dimensions,
            duration_ms: self.duration_ms,
            file_name: self.file_name,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            page_count: self.page_count,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
            url: self.url,
        })
    }
}
