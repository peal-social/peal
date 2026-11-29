pub use crate::prelude::*;

/// How long a recycling rule waits from one post to the next. Each post is due at the same wall-clock time as the source, in its time zone; a month shorter than the source's day takes its last day.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct RecyclingInterval {
    /// How many units the interval lasts: from 1 to 365 days, 52 weeks or 12 months.
    #[serde(default)]
    pub count: i64,
    /// What the interval counts in.
    pub unit: RecyclingUnit,
}

impl RecyclingInterval {
    pub fn builder() -> RecyclingIntervalBuilder {
        <RecyclingIntervalBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingIntervalBuilder {
    count: Option<i64>,
    unit: Option<RecyclingUnit>,
}

impl RecyclingIntervalBuilder {
    pub fn count(mut self, value: i64) -> Self {
        self.count = Some(value);
        self
    }

    pub fn unit(mut self, value: RecyclingUnit) -> Self {
        self.unit = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RecyclingInterval`].
    /// This method will fail if any of the following fields are not set:
    /// - [`count`](RecyclingIntervalBuilder::count)
    /// - [`unit`](RecyclingIntervalBuilder::unit)
    pub fn build(self) -> Result<RecyclingInterval, BuildError> {
        Ok(RecyclingInterval {
            count: self
                .count
                .ok_or_else(|| BuildError::missing_field("count"))?,
            unit: self.unit.ok_or_else(|| BuildError::missing_field("unit"))?,
        })
    }
}
