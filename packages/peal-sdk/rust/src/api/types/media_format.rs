pub use crate::prelude::*;

/// What a platform takes of one file type. A limit that is null is one the platform does not have, or that Peal does not check.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MediaFormat {
    /// The file type these limits are for.
    #[serde(rename = "contentType")]
    pub content_type: MediaContentType,
    /// What kind of file the type is.
    pub kind: MediaKind,
    /// The widest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
    #[serde(rename = "maxAspectRatio")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::number_serializers::option")]
    pub max_aspect_ratio: Option<f64>,
    /// The largest the file may be, in bytes. Null when Peal checks no such limit.
    #[serde(rename = "maxByteSize")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_byte_size: Option<i64>,
    /// The longest the file may play, in milliseconds. Null when Peal checks no such limit.
    #[serde(rename = "maxDurationMs")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_duration_ms: Option<i64>,
    /// The most files a post holding a file of this type may show. Null when Peal checks no such limit.
    #[serde(rename = "maxMediaWith")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_media_with: Option<i64>,
    /// The most pixels the file may have: its width times its height. Null when Peal checks no such limit.
    #[serde(rename = "maxPixels")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_pixels: Option<i64>,
    /// The most pixels each of the width and the height may have. Null when Peal checks no such limit.
    #[serde(rename = "maxSide")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_side: Option<i64>,
    /// The most pixels the width and the height may have together. Left out where the platform has no such limit.
    #[serde(rename = "maxSideSum")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_side_sum: Option<i64>,
    /// The tallest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
    #[serde(rename = "minAspectRatio")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::number_serializers::option")]
    pub min_aspect_ratio: Option<f64>,
    /// The smallest the file may be, in bytes. Null when Peal checks no such limit.
    #[serde(rename = "minByteSize")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_byte_size: Option<i64>,
    /// The shortest the file may play, in milliseconds. Null when Peal checks no such limit.
    #[serde(rename = "minDurationMs")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_duration_ms: Option<i64>,
    /// The fewest pixels each of the width and the height may have. Null when Peal checks no such limit.
    #[serde(rename = "minSide")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_side: Option<i64>,
}

impl MediaFormat {
    pub fn builder() -> MediaFormatBuilder {
        <MediaFormatBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaFormatBuilder {
    content_type: Option<MediaContentType>,
    kind: Option<MediaKind>,
    max_aspect_ratio: Option<f64>,
    max_byte_size: Option<i64>,
    max_duration_ms: Option<i64>,
    max_media_with: Option<i64>,
    max_pixels: Option<i64>,
    max_side: Option<i64>,
    max_side_sum: Option<i64>,
    min_aspect_ratio: Option<f64>,
    min_byte_size: Option<i64>,
    min_duration_ms: Option<i64>,
    min_side: Option<i64>,
}

impl MediaFormatBuilder {
    pub fn content_type(mut self, value: MediaContentType) -> Self {
        self.content_type = Some(value);
        self
    }

    pub fn kind(mut self, value: MediaKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn max_aspect_ratio(mut self, value: f64) -> Self {
        self.max_aspect_ratio = Some(value);
        self
    }

    pub fn max_byte_size(mut self, value: i64) -> Self {
        self.max_byte_size = Some(value);
        self
    }

    pub fn max_duration_ms(mut self, value: i64) -> Self {
        self.max_duration_ms = Some(value);
        self
    }

    pub fn max_media_with(mut self, value: i64) -> Self {
        self.max_media_with = Some(value);
        self
    }

    pub fn max_pixels(mut self, value: i64) -> Self {
        self.max_pixels = Some(value);
        self
    }

    pub fn max_side(mut self, value: i64) -> Self {
        self.max_side = Some(value);
        self
    }

    pub fn max_side_sum(mut self, value: i64) -> Self {
        self.max_side_sum = Some(value);
        self
    }

    pub fn min_aspect_ratio(mut self, value: f64) -> Self {
        self.min_aspect_ratio = Some(value);
        self
    }

    pub fn min_byte_size(mut self, value: i64) -> Self {
        self.min_byte_size = Some(value);
        self
    }

    pub fn min_duration_ms(mut self, value: i64) -> Self {
        self.min_duration_ms = Some(value);
        self
    }

    pub fn min_side(mut self, value: i64) -> Self {
        self.min_side = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`MediaFormat`].
    /// This method will fail if any of the following fields are not set:
    /// - [`content_type`](MediaFormatBuilder::content_type)
    /// - [`kind`](MediaFormatBuilder::kind)
    pub fn build(self) -> Result<MediaFormat, BuildError> {
        Ok(MediaFormat {
            content_type: self
                .content_type
                .ok_or_else(|| BuildError::missing_field("content_type"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            max_aspect_ratio: self.max_aspect_ratio,
            max_byte_size: self.max_byte_size,
            max_duration_ms: self.max_duration_ms,
            max_media_with: self.max_media_with,
            max_pixels: self.max_pixels,
            max_side: self.max_side,
            max_side_sum: self.max_side_sum,
            min_aspect_ratio: self.min_aspect_ratio,
            min_byte_size: self.min_byte_size,
            min_duration_ms: self.min_duration_ms,
            min_side: self.min_side,
        })
    }
}
