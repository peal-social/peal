pub use crate::prelude::*;

/// What a partner held at the end of a day (UTC).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartnerUsageDay {
    /// How many channels were connected across the partner's workspaces and its home workspace.
    #[serde(default)]
    pub channels: i64,
    /// The day, in UTC, as `2026-11-10`.
    #[serde(default)]
    pub day: NaiveDate,
    /// How many workspaces the partner owned.
    #[serde(default)]
    pub workspaces: i64,
}

impl PartnerUsageDay {
    pub fn builder() -> PartnerUsageDayBuilder {
        <PartnerUsageDayBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerUsageDayBuilder {
    channels: Option<i64>,
    day: Option<NaiveDate>,
    workspaces: Option<i64>,
}

impl PartnerUsageDayBuilder {
    pub fn channels(mut self, value: i64) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn day(mut self, value: NaiveDate) -> Self {
        self.day = Some(value);
        self
    }

    pub fn workspaces(mut self, value: i64) -> Self {
        self.workspaces = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartnerUsageDay`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channels`](PartnerUsageDayBuilder::channels)
    /// - [`day`](PartnerUsageDayBuilder::day)
    /// - [`workspaces`](PartnerUsageDayBuilder::workspaces)
    pub fn build(self) -> Result<PartnerUsageDay, BuildError> {
        Ok(PartnerUsageDay {
            channels: self
                .channels
                .ok_or_else(|| BuildError::missing_field("channels"))?,
            day: self.day.ok_or_else(|| BuildError::missing_field("day"))?,
            workspaces: self
                .workspaces
                .ok_or_else(|| BuildError::missing_field("workspaces"))?,
        })
    }
}
