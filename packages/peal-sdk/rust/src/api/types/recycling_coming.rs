pub use crate::prelude::*;

/// A post a recycling rule will make, and the variant it will say.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RecyclingComing {
    /// When the post is due, in UTC (ISO 8601). On a queue, it takes the queue's first free slot from then.
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub at: DateTime<FixedOffset>,
    /// Its place among the rule's posts, from 1 for the source.
    #[serde(default)]
    pub occurrence: i64,
    /// The place of the variant it will say, from 1; null for the source's own text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variant: Option<i64>,
}

impl RecyclingComing {
    pub fn builder() -> RecyclingComingBuilder {
        <RecyclingComingBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingComingBuilder {
    at: Option<DateTime<FixedOffset>>,
    occurrence: Option<i64>,
    variant: Option<i64>,
}

impl RecyclingComingBuilder {
    pub fn at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.at = Some(value);
        self
    }

    pub fn occurrence(mut self, value: i64) -> Self {
        self.occurrence = Some(value);
        self
    }

    pub fn variant(mut self, value: i64) -> Self {
        self.variant = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RecyclingComing`].
    /// This method will fail if any of the following fields are not set:
    /// - [`at`](RecyclingComingBuilder::at)
    /// - [`occurrence`](RecyclingComingBuilder::occurrence)
    pub fn build(self) -> Result<RecyclingComing, BuildError> {
        Ok(RecyclingComing {
            at: self.at.ok_or_else(|| BuildError::missing_field("at"))?,
            occurrence: self
                .occurrence
                .ok_or_else(|| BuildError::missing_field("occurrence"))?,
            variant: self.variant,
        })
    }
}
