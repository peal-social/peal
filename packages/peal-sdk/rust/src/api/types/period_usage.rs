pub use crate::prelude::*;

/// A count that starts again from zero at `resetsAt`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PeriodUsage {
    /// When the count starts again from zero, in UTC (ISO 8601).
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
    /// How many were used so far.
    #[serde(default)]
    pub used: i64,
}

impl PeriodUsage {
    pub fn builder() -> PeriodUsageBuilder {
        <PeriodUsageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PeriodUsageBuilder {
    resets_at: Option<DateTime<FixedOffset>>,
    used: Option<i64>,
}

impl PeriodUsageBuilder {
    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    pub fn used(mut self, value: i64) -> Self {
        self.used = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PeriodUsage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`resets_at`](PeriodUsageBuilder::resets_at)
    /// - [`used`](PeriodUsageBuilder::used)
    pub fn build(self) -> Result<PeriodUsage, BuildError> {
        Ok(PeriodUsage {
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
            used: self.used.ok_or_else(|| BuildError::missing_field("used"))?,
        })
    }
}
