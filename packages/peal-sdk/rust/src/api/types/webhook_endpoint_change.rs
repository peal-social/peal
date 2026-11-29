pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WebhookEndpointChange {
    /// The ids of the channels the endpoint hears about, 50 at most. Empty for every channel again.
    #[serde(rename = "channelIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_ids: Option<Vec<String>>,
    /// What the endpoint is for, 200 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Whether the endpoint is on. Turned off, it is sent nothing and its pending deliveries fail; turned back on, it forgets the failures that turned it off.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// The events the endpoint subscribes to: one at least.
    #[serde(rename = "eventTypes")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event_types: Option<Vec<SubscribableWebhookEventType>>,
    /// The whole list of headers, 5 at most, in place of those the endpoint had: `[]` removes them, and leaving it out keeps them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<Vec<WebhookHeaderChange>>,
    /// The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it. On another origin, on an endpoint with headers, `headers` must come with it, each with its `value`, or `[]`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// The ids of the workspaces the endpoint hears, 200 at most. Empty for every one again. Only for an endpoint of the `partner` scope (422 `WebhookFilterRefused` on any other).
    #[serde(rename = "workspaceIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_ids: Option<Vec<String>>,
}

impl WebhookEndpointChange {
    pub fn builder() -> WebhookEndpointChangeBuilder {
        <WebhookEndpointChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookEndpointChangeBuilder {
    channel_ids: Option<Vec<String>>,
    description: Option<String>,
    enabled: Option<bool>,
    event_types: Option<Vec<SubscribableWebhookEventType>>,
    headers: Option<Vec<WebhookHeaderChange>>,
    url: Option<String>,
    workspace_ids: Option<Vec<String>>,
}

impl WebhookEndpointChangeBuilder {
    pub fn channel_ids(mut self, value: Vec<String>) -> Self {
        self.channel_ids = Some(value);
        self
    }

    pub fn description(mut self, value: impl Into<String>) -> Self {
        self.description = Some(value.into());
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

    pub fn headers(mut self, value: Vec<WebhookHeaderChange>) -> Self {
        self.headers = Some(value);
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

    /// Consumes the builder and constructs a [`WebhookEndpointChange`].
    pub fn build(self) -> Result<WebhookEndpointChange, BuildError> {
        Ok(WebhookEndpointChange {
            channel_ids: self.channel_ids,
            description: self.description,
            enabled: self.enabled,
            event_types: self.event_types,
            headers: self.headers,
            url: self.url,
            workspace_ids: self.workspace_ids,
        })
    }
}
