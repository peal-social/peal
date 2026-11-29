pub use crate::prelude::*;

/// One of a range's posts that people did the most with, on one channel.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct TopPost {
    /// The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// Likes, reposts, replies and quotes together.
    #[serde(default)]
    pub engagement: i64,
    /// The post's latest counts on the channel.
    #[serde(default)]
    pub metrics: PostMetrics,
    /// The post's address on the platform; null when the platform gave none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// The post's id.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// When the post went live on the channel, in UTC (ISO 8601).
    #[serde(rename = "publishedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub published_at: DateTime<FixedOffset>,
    /// The id of the post's target on the channel, as the post lists it in `targets`.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
}

impl TopPost {
    pub fn builder() -> TopPostBuilder {
        <TopPostBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TopPostBuilder {
    channel_id: Option<String>,
    engagement: Option<i64>,
    metrics: Option<PostMetrics>,
    permalink: Option<String>,
    post_id: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
    target_id: Option<String>,
}

impl TopPostBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn engagement(mut self, value: i64) -> Self {
        self.engagement = Some(value);
        self
    }

    pub fn metrics(mut self, value: PostMetrics) -> Self {
        self.metrics = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`TopPost`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](TopPostBuilder::channel_id)
    /// - [`engagement`](TopPostBuilder::engagement)
    /// - [`metrics`](TopPostBuilder::metrics)
    /// - [`post_id`](TopPostBuilder::post_id)
    /// - [`published_at`](TopPostBuilder::published_at)
    /// - [`target_id`](TopPostBuilder::target_id)
    pub fn build(self) -> Result<TopPost, BuildError> {
        Ok(TopPost {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            engagement: self
                .engagement
                .ok_or_else(|| BuildError::missing_field("engagement"))?,
            metrics: self
                .metrics
                .ok_or_else(|| BuildError::missing_field("metrics"))?,
            permalink: self.permalink,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            published_at: self
                .published_at
                .ok_or_else(|| BuildError::missing_field("published_at"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
        })
    }
}
