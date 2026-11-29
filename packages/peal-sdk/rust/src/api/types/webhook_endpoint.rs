pub use crate::prelude::*;

/// Where a workspace is told what happens in it. It never shows its signing secret, which is shown once, when it is created or rotated.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct WebhookEndpoint {
    /// The ids of the channels it hears about, as saved. Empty for every channel. An event about no channel (a file, a boost) reaches it whatever it lists.
    #[serde(rename = "channelIds")]
    #[serde(default)]
    pub channel_ids: Vec<String>,
    /// When the endpoint was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// What the endpoint is for. Empty when none was given.
    #[serde(default)]
    pub description: String,
    /// When the endpoint was turned off, in UTC (ISO 8601). Null while it is on.
    #[serde(rename = "disabledAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub disabled_at: Option<DateTime<FixedOffset>>,
    /// Why the endpoint was turned off. Null while it is on.
    #[serde(rename = "disabledReason")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disabled_reason: Option<WebhookDisabledReason>,
    /// Whether the endpoint is on. Off, it is sent nothing, and events that happen meanwhile are not kept for it.
    #[serde(default)]
    pub enabled: bool,
    /// The events the endpoint subscribes to.
    #[serde(rename = "eventTypes")]
    #[serde(default)]
    pub event_types: Vec<SubscribableWebhookEventType>,
    /// Since when every attempt has failed, in UTC (ISO 8601). Null once one succeeded.
    #[serde(rename = "failingSince")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub failing_since: Option<DateTime<FixedOffset>>,
    /// The names of the headers its deliveries carry beside Peal's own. Their values are never shown: send them again to change them.
    #[serde(rename = "headerNames")]
    #[serde(default)]
    pub header_names: Vec<String>,
    /// The endpoint's id.
    #[serde(default)]
    pub id: String,
    /// Until when the secret before the last rotation still signs deliveries beside the current one, in UTC (ISO 8601). Null when only the current one does.
    #[serde(rename = "previousSecretExpiresAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub previous_secret_expires_at: Option<DateTime<FixedOffset>>,
    /// What the endpoint hears.
    pub scope: WebhookEndpointScope,
    /// When the endpoint was last changed, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
    /// The HTTPS address Peal sends the events to.
    #[serde(default)]
    pub url: String,
    /// The ids of the workspaces a `partner` endpoint hears, as saved. Empty for every one it hears, and always empty on an endpoint of the `workspace` scope.
    #[serde(rename = "workspaceIds")]
    #[serde(default)]
    pub workspace_ids: Vec<String>,
}

impl WebhookEndpoint {
    pub fn builder() -> WebhookEndpointBuilder {
        <WebhookEndpointBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookEndpointBuilder {
    channel_ids: Option<Vec<String>>,
    created_at: Option<DateTime<FixedOffset>>,
    description: Option<String>,
    disabled_at: Option<DateTime<FixedOffset>>,
    disabled_reason: Option<WebhookDisabledReason>,
    enabled: Option<bool>,
    event_types: Option<Vec<SubscribableWebhookEventType>>,
    failing_since: Option<DateTime<FixedOffset>>,
    header_names: Option<Vec<String>>,
    id: Option<String>,
    previous_secret_expires_at: Option<DateTime<FixedOffset>>,
    scope: Option<WebhookEndpointScope>,
    updated_at: Option<DateTime<FixedOffset>>,
    url: Option<String>,
    workspace_ids: Option<Vec<String>>,
}

impl WebhookEndpointBuilder {
    pub fn channel_ids(mut self, value: Vec<String>) -> Self {
        self.channel_ids = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn description(mut self, value: impl Into<String>) -> Self {
        self.description = Some(value.into());
        self
    }

    pub fn disabled_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.disabled_at = Some(value);
        self
    }

    pub fn disabled_reason(mut self, value: WebhookDisabledReason) -> Self {
        self.disabled_reason = Some(value);
        self
    }

    pub fn enabled(mut self, value: bool) -> Self {
        self.enabled = Some(value);
        self
    }

    pub fn event_types(mut self, value: Vec<SubscribableWebhookEventType>) -> Self {
        self.event_types = Some(value);
        self
    }

    pub fn failing_since(mut self, value: DateTime<FixedOffset>) -> Self {
        self.failing_since = Some(value);
        self
    }

    pub fn header_names(mut self, value: Vec<String>) -> Self {
        self.header_names = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn previous_secret_expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.previous_secret_expires_at = Some(value);
        self
    }

    pub fn scope(mut self, value: WebhookEndpointScope) -> Self {
        self.scope = Some(value);
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    pub fn workspace_ids(mut self, value: Vec<String>) -> Self {
        self.workspace_ids = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`WebhookEndpoint`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_ids`](WebhookEndpointBuilder::channel_ids)
    /// - [`created_at`](WebhookEndpointBuilder::created_at)
    /// - [`description`](WebhookEndpointBuilder::description)
    /// - [`enabled`](WebhookEndpointBuilder::enabled)
    /// - [`event_types`](WebhookEndpointBuilder::event_types)
    /// - [`header_names`](WebhookEndpointBuilder::header_names)
    /// - [`id`](WebhookEndpointBuilder::id)
    /// - [`scope`](WebhookEndpointBuilder::scope)
    /// - [`updated_at`](WebhookEndpointBuilder::updated_at)
    /// - [`url`](WebhookEndpointBuilder::url)
    /// - [`workspace_ids`](WebhookEndpointBuilder::workspace_ids)
    pub fn build(self) -> Result<WebhookEndpoint, BuildError> {
        Ok(WebhookEndpoint {
            channel_ids: self
                .channel_ids
                .ok_or_else(|| BuildError::missing_field("channel_ids"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            description: self
                .description
                .ok_or_else(|| BuildError::missing_field("description"))?,
            disabled_at: self.disabled_at,
            disabled_reason: self.disabled_reason,
            enabled: self
                .enabled
                .ok_or_else(|| BuildError::missing_field("enabled"))?,
            event_types: self
                .event_types
                .ok_or_else(|| BuildError::missing_field("event_types"))?,
            failing_since: self.failing_since,
            header_names: self
                .header_names
                .ok_or_else(|| BuildError::missing_field("header_names"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            previous_secret_expires_at: self.previous_secret_expires_at,
            scope: self
                .scope
                .ok_or_else(|| BuildError::missing_field("scope"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
            url: self.url.ok_or_else(|| BuildError::missing_field("url"))?,
            workspace_ids: self
                .workspace_ids
                .ok_or_else(|| BuildError::missing_field("workspace_ids"))?,
        })
    }
}
