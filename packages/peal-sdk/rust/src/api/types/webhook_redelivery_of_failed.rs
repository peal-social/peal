pub use crate::prelude::*;

/// An endpoint's failed deliveries to send again, made in a time range, of a type.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WebhookRedeliveryOfFailed {
    /// The id of the endpoint whose failed deliveries to send.
    #[serde(rename = "endpointId")]
    #[serde(default)]
    pub endpoint_id: String,
    /// Only the deliveries of this event type. Any when left out.
    #[serde(rename = "eventType")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event_type: Option<SubscribableWebhookEventType>,
    /// Only the deliveries made at or after this instant, in UTC (ISO 8601).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub since: Option<DateTime<FixedOffset>>,
    /// Only the deliveries made before this instant, in UTC (ISO 8601).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub until: Option<DateTime<FixedOffset>>,
}

impl WebhookRedeliveryOfFailed {
    pub fn builder() -> WebhookRedeliveryOfFailedBuilder {
        <WebhookRedeliveryOfFailedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookRedeliveryOfFailedBuilder {
    endpoint_id: Option<String>,
    event_type: Option<SubscribableWebhookEventType>,
    since: Option<DateTime<FixedOffset>>,
    until: Option<DateTime<FixedOffset>>,
}

impl WebhookRedeliveryOfFailedBuilder {
    pub fn endpoint_id(mut self, value: impl Into<String>) -> Self {
        self.endpoint_id = Some(value.into());
        self
    }

    pub fn event_type(mut self, value: SubscribableWebhookEventType) -> Self {
        self.event_type = Some(value);
        self
    }

    pub fn since(mut self, value: DateTime<FixedOffset>) -> Self {
        self.since = Some(value);
        self
    }

    pub fn until(mut self, value: DateTime<FixedOffset>) -> Self {
        self.until = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`WebhookRedeliveryOfFailed`].
    /// This method will fail if any of the following fields are not set:
    /// - [`endpoint_id`](WebhookRedeliveryOfFailedBuilder::endpoint_id)
    pub fn build(self) -> Result<WebhookRedeliveryOfFailed, BuildError> {
        Ok(WebhookRedeliveryOfFailed {
            endpoint_id: self
                .endpoint_id
                .ok_or_else(|| BuildError::missing_field("endpoint_id"))?,
            event_type: self.event_type,
            since: self.since,
            until: self.until,
        })
    }
}
