pub use crate::prelude::*;

/// A post's counts as read at one moment.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct MetricsSnapshot {
    /// When the counts were read, in UTC (ISO 8601).
    #[serde(rename = "collectedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub collected_at: DateTime<FixedOffset>,
    /// The counts as read then.
    #[serde(default)]
    pub metrics: PostMetrics,
}

impl MetricsSnapshot {
    pub fn builder() -> MetricsSnapshotBuilder {
        <MetricsSnapshotBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MetricsSnapshotBuilder {
    collected_at: Option<DateTime<FixedOffset>>,
    metrics: Option<PostMetrics>,
}

impl MetricsSnapshotBuilder {
    pub fn collected_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.collected_at = Some(value);
        self
    }

    pub fn metrics(mut self, value: PostMetrics) -> Self {
        self.metrics = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`MetricsSnapshot`].
    /// This method will fail if any of the following fields are not set:
    /// - [`collected_at`](MetricsSnapshotBuilder::collected_at)
    /// - [`metrics`](MetricsSnapshotBuilder::metrics)
    pub fn build(self) -> Result<MetricsSnapshot, BuildError> {
        Ok(MetricsSnapshot {
            collected_at: self
                .collected_at
                .ok_or_else(|| BuildError::missing_field("collected_at"))?,
            metrics: self
                .metrics
                .ok_or_else(|| BuildError::missing_field("metrics"))?,
        })
    }
}
