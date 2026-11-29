pub use crate::prelude::*;

/// A post on one of its channels, and its counts over time.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct TargetMetrics {
    /// The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// Whether its counts are still read: every hour for 48 hours after it went live, then every day until it is 30 days old.
    #[serde(default)]
    pub collecting: bool,
    /// When its counts were read last, in UTC (ISO 8601); null when they were not read yet.
    #[serde(rename = "lastCollectedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_collected_at: Option<DateTime<FixedOffset>>,
    /// Its counts as read last; null when they were not read yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest: Option<PostMetrics>,
    /// The post's address on the platform; null when the platform gave none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// When the post went live on the channel, in UTC (ISO 8601).
    #[serde(rename = "publishedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub published_at: DateTime<FixedOffset>,
    /// Every reading of its counts, oldest first.
    #[serde(default)]
    pub snapshots: Vec<MetricsSnapshot>,
    /// The id of the post's target on the channel, as the post lists it in `targets`.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
}

impl TargetMetrics {
    pub fn builder() -> TargetMetricsBuilder {
        <TargetMetricsBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TargetMetricsBuilder {
    channel_id: Option<String>,
    collecting: Option<bool>,
    last_collected_at: Option<DateTime<FixedOffset>>,
    latest: Option<PostMetrics>,
    permalink: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
    snapshots: Option<Vec<MetricsSnapshot>>,
    target_id: Option<String>,
}

impl TargetMetricsBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn collecting(mut self, value: bool) -> Self {
        self.collecting = Some(value);
        self
    }

    pub fn last_collected_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_collected_at = Some(value);
        self
    }

    pub fn latest(mut self, value: PostMetrics) -> Self {
        self.latest = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    pub fn snapshots(mut self, value: Vec<MetricsSnapshot>) -> Self {
        self.snapshots = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`TargetMetrics`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](TargetMetricsBuilder::channel_id)
    /// - [`collecting`](TargetMetricsBuilder::collecting)
    /// - [`published_at`](TargetMetricsBuilder::published_at)
    /// - [`snapshots`](TargetMetricsBuilder::snapshots)
    /// - [`target_id`](TargetMetricsBuilder::target_id)
    pub fn build(self) -> Result<TargetMetrics, BuildError> {
        Ok(TargetMetrics {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            collecting: self
                .collecting
                .ok_or_else(|| BuildError::missing_field("collecting"))?,
            last_collected_at: self.last_collected_at,
            latest: self.latest,
            permalink: self.permalink,
            published_at: self
                .published_at
                .ok_or_else(|| BuildError::missing_field("published_at"))?,
            snapshots: self
                .snapshots
                .ok_or_else(|| BuildError::missing_field("snapshots"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
        })
    }
}
