pub use crate::prelude::*;

/// A workspace's inbox threads that wait for an answer, counted.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct OverviewInbox {
    /// How many threads of the inbox have a comment waiting for an answer.
    #[serde(default)]
    pub unanswered: i64,
}

impl OverviewInbox {
    pub fn builder() -> OverviewInboxBuilder {
        <OverviewInboxBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct OverviewInboxBuilder {
    unanswered: Option<i64>,
}

impl OverviewInboxBuilder {
    pub fn unanswered(mut self, value: i64) -> Self {
        self.unanswered = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`OverviewInbox`].
    /// This method will fail if any of the following fields are not set:
    /// - [`unanswered`](OverviewInboxBuilder::unanswered)
    pub fn build(self) -> Result<OverviewInbox, BuildError> {
        Ok(OverviewInbox {
            unanswered: self
                .unanswered
                .ok_or_else(|| BuildError::missing_field("unanswered"))?,
        })
    }
}
