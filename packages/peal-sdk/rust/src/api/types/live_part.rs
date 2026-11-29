pub use crate::prelude::*;

/// A part of a post that is live on a channel.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct LivePart {
    /// The part's place in the post, from 0 (the first part).
    #[serde(default)]
    pub index: i64,
    /// The part's address on the platform. Null when the platform gave none, or a member confirmed the part by hand without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// The platform's id for the part. Null when Peal does not know it, as for a part a member confirmed by hand.
    #[serde(rename = "platformPostId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform_post_id: Option<String>,
    /// When the part went out, in UTC (ISO 8601).
    #[serde(rename = "publishedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub published_at: DateTime<FixedOffset>,
}

impl LivePart {
    pub fn builder() -> LivePartBuilder {
        <LivePartBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LivePartBuilder {
    index: Option<i64>,
    permalink: Option<String>,
    platform_post_id: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
}

impl LivePartBuilder {
    pub fn index(mut self, value: i64) -> Self {
        self.index = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn platform_post_id(mut self, value: impl Into<String>) -> Self {
        self.platform_post_id = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`LivePart`].
    /// This method will fail if any of the following fields are not set:
    /// - [`index`](LivePartBuilder::index)
    /// - [`published_at`](LivePartBuilder::published_at)
    pub fn build(self) -> Result<LivePart, BuildError> {
        Ok(LivePart {
            index: self
                .index
                .ok_or_else(|| BuildError::missing_field("index"))?,
            permalink: self.permalink,
            platform_post_id: self.platform_post_id,
            published_at: self
                .published_at
                .ok_or_else(|| BuildError::missing_field("published_at"))?,
        })
    }
}
