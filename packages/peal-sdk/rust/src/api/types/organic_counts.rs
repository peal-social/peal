pub use crate::prelude::*;

/// A post's organic counts on one channel, as analytics last read them.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct OrganicCounts {
    /// The id of the channel the post went out on.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// How many times the post was shown, as last read; null where the platform tells none, which is not zero.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub impressions: Option<i64>,
    /// The post's likes, as last read; null where the platform tells none, which is not zero.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<i64>,
    /// When analytics last read the counts, in UTC (ISO 8601). Null before the first read, or where the platform's counts are not read: the counts are then null too.
    #[serde(rename = "readAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub read_at: Option<DateTime<FixedOffset>>,
    /// The post's replies, as last read; null where the platform tells none, which is not zero.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replies: Option<i64>,
    /// The post's reposts, as last read; null where the platform tells none, which is not zero.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reposts: Option<i64>,
}

impl OrganicCounts {
    pub fn builder() -> OrganicCountsBuilder {
        <OrganicCountsBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct OrganicCountsBuilder {
    channel_id: Option<String>,
    impressions: Option<i64>,
    likes: Option<i64>,
    read_at: Option<DateTime<FixedOffset>>,
    replies: Option<i64>,
    reposts: Option<i64>,
}

impl OrganicCountsBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn impressions(mut self, value: i64) -> Self {
        self.impressions = Some(value);
        self
    }

    pub fn likes(mut self, value: i64) -> Self {
        self.likes = Some(value);
        self
    }

    pub fn read_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.read_at = Some(value);
        self
    }

    pub fn replies(mut self, value: i64) -> Self {
        self.replies = Some(value);
        self
    }

    pub fn reposts(mut self, value: i64) -> Self {
        self.reposts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`OrganicCounts`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](OrganicCountsBuilder::channel_id)
    pub fn build(self) -> Result<OrganicCounts, BuildError> {
        Ok(OrganicCounts {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            impressions: self.impressions,
            likes: self.likes,
            read_at: self.read_at,
            replies: self.replies,
            reposts: self.reposts,
        })
    }
}
