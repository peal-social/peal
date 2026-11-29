pub use crate::prelude::*;

/// What a call to send many deliveries again did.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WebhookBulkRedelivery {
    /// The new deliveries, still pending: one per delivery sent again.
    #[serde(default)]
    pub redelivered: Vec<WebhookDelivery>,
    /// How many more failed deliveries the selection holds: call again for them. 0 for a call by ids.
    #[serde(default)]
    pub remaining: i64,
    /// The deliveries asked for that were not sent again.
    #[serde(default)]
    pub skipped: Vec<WebhookRedeliverySkipped>,
}

impl WebhookBulkRedelivery {
    pub fn builder() -> WebhookBulkRedeliveryBuilder {
        <WebhookBulkRedeliveryBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookBulkRedeliveryBuilder {
    redelivered: Option<Vec<WebhookDelivery>>,
    remaining: Option<i64>,
    skipped: Option<Vec<WebhookRedeliverySkipped>>,
}

impl WebhookBulkRedeliveryBuilder {
    pub fn redelivered(mut self, value: Vec<WebhookDelivery>) -> Self {
        self.redelivered = Some(value);
        self
    }

    pub fn remaining(mut self, value: i64) -> Self {
        self.remaining = Some(value);
        self
    }

    pub fn skipped(mut self, value: Vec<WebhookRedeliverySkipped>) -> Self {
        self.skipped = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`WebhookBulkRedelivery`].
    /// This method will fail if any of the following fields are not set:
    /// - [`redelivered`](WebhookBulkRedeliveryBuilder::redelivered)
    /// - [`remaining`](WebhookBulkRedeliveryBuilder::remaining)
    /// - [`skipped`](WebhookBulkRedeliveryBuilder::skipped)
    pub fn build(self) -> Result<WebhookBulkRedelivery, BuildError> {
        Ok(WebhookBulkRedelivery {
            redelivered: self
                .redelivered
                .ok_or_else(|| BuildError::missing_field("redelivered"))?,
            remaining: self
                .remaining
                .ok_or_else(|| BuildError::missing_field("remaining"))?,
            skipped: self
                .skipped
                .ok_or_else(|| BuildError::missing_field("skipped"))?,
        })
    }
}
