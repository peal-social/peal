pub use crate::prelude::*;

/// What a platform takes of a post's images and videos.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct MediaCapabilities {
    /// What the platform takes of each file's alt text.
    #[serde(rename = "altText")]
    #[serde(default)]
    pub alt_text: MediaCapabilitiesAltText,
    /// The file types the platform takes, each with its limits; a type left out is refused. Null when Peal knows none of the platform's media rules yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formats: Option<Vec<MediaFormat>>,
    /// The most images and videos a post may show, together.
    #[serde(rename = "maxCount")]
    #[serde(default)]
    pub max_count: i64,
    /// The most bytes all of a part's files may weigh together. Left out where the platform has no such limit.
    #[serde(rename = "maxTotalByteSize")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_total_byte_size: Option<i64>,
    /// The most videos a post may show. Null when Peal checks no such limit apart from `maxCount`.
    #[serde(rename = "maxVideos")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_videos: Option<i64>,
    /// Whether one post may show images and videos together. Null when Peal does not know.
    #[serde(rename = "mixesKinds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mixes_kinds: Option<bool>,
    /// Whether the platform publishes nothing without an image or a video.
    #[serde(default)]
    pub required: bool,
}

impl MediaCapabilities {
    pub fn builder() -> MediaCapabilitiesBuilder {
        <MediaCapabilitiesBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaCapabilitiesBuilder {
    alt_text: Option<MediaCapabilitiesAltText>,
    formats: Option<Vec<MediaFormat>>,
    max_count: Option<i64>,
    max_total_byte_size: Option<i64>,
    max_videos: Option<i64>,
    mixes_kinds: Option<bool>,
    required: Option<bool>,
}

impl MediaCapabilitiesBuilder {
    pub fn alt_text(mut self, value: MediaCapabilitiesAltText) -> Self {
        self.alt_text = Some(value);
        self
    }

    pub fn formats(mut self, value: Vec<MediaFormat>) -> Self {
        self.formats = Some(value);
        self
    }

    pub fn max_count(mut self, value: i64) -> Self {
        self.max_count = Some(value);
        self
    }

    pub fn max_total_byte_size(mut self, value: i64) -> Self {
        self.max_total_byte_size = Some(value);
        self
    }

    pub fn max_videos(mut self, value: i64) -> Self {
        self.max_videos = Some(value);
        self
    }

    pub fn mixes_kinds(mut self, value: bool) -> Self {
        self.mixes_kinds = Some(value);
        self
    }

    pub fn required(mut self, value: bool) -> Self {
        self.required = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`MediaCapabilities`].
    /// This method will fail if any of the following fields are not set:
    /// - [`alt_text`](MediaCapabilitiesBuilder::alt_text)
    /// - [`max_count`](MediaCapabilitiesBuilder::max_count)
    /// - [`required`](MediaCapabilitiesBuilder::required)
    pub fn build(self) -> Result<MediaCapabilities, BuildError> {
        Ok(MediaCapabilities {
            alt_text: self
                .alt_text
                .ok_or_else(|| BuildError::missing_field("alt_text"))?,
            formats: self.formats,
            max_count: self
                .max_count
                .ok_or_else(|| BuildError::missing_field("max_count"))?,
            max_total_byte_size: self.max_total_byte_size,
            max_videos: self.max_videos,
            mixes_kinds: self.mixes_kinds,
            required: self
                .required
                .ok_or_else(|| BuildError::missing_field("required"))?,
        })
    }
}
