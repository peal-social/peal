pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct NewWebhookEndpoint {
    /// The ids of the channels the endpoint hears about, 50 at most. Every channel when left out or empty. An event about no channel (a file, a boost) reaches it whatever it lists.
    #[serde(rename = "channelIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_ids: Option<Vec<String>>,
    /// What the endpoint is for, 200 characters at most. Empty when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Whether the endpoint is on. On when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// The events the endpoint subscribes to: one at least.
    #[serde(rename = "eventTypes")]
    #[serde(default)]
    pub event_types: Vec<SubscribableWebhookEventType>,
    /// Headers every delivery carries beside Peal's own, 5 at most, each name once whatever its case. None when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<Vec<WebhookHeader>>,
    /// What the endpoint hears. `workspace` when left out; `partner` only in a partner account's home workspace.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<WebhookEndpointScope>,
    /// The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it.
    #[serde(default)]
    pub url: String,
    /// The ids of the workspaces a `partner` endpoint hears, 200 at most, its home workspace only if listed. Every one when left out or empty. Refused on any other scope.
    #[serde(rename = "workspaceIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_ids: Option<Vec<String>>,
}

impl NewWebhookEndpoint {
    pub fn builder() -> NewWebhookEndpointBuilder {
        <NewWebhookEndpointBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewWebhookEndpointBuilder {
    channel_ids: Option<Vec<String>>,
    description: Option<String>,
    enabled: Option<bool>,
    event_types: Option<Vec<SubscribableWebhookEventType>>,
    headers: Option<Vec<WebhookHeader>>,
    scope: Option<WebhookEndpointScope>,
    url: Option<String>,
    workspace_ids: Option<Vec<String>>,
}

impl NewWebhookEndpointBuilder {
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

    pub fn headers(mut self, value: Vec<WebhookHeader>) -> Self {
        self.headers = Some(value);
        self
    }

    pub fn scope(mut self, value: WebhookEndpointScope) -> Self {
        self.scope = Some(value);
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

    /// Consumes the builder and constructs a [`NewWebhookEndpoint`].
    /// This method will fail if any of the following fields are not set:
    /// - [`event_types`](NewWebhookEndpointBuilder::event_types)
    /// - [`url`](NewWebhookEndpointBuilder::url)
    pub fn build(self) -> Result<NewWebhookEndpoint, BuildError> {
        Ok(NewWebhookEndpoint {
            channel_ids: self.channel_ids,
            description: self.description,
            enabled: self.enabled,
            event_types: self
                .event_types
                .ok_or_else(|| BuildError::missing_field("event_types"))?,
            headers: self.headers,
            scope: self.scope,
            url: self.url.ok_or_else(|| BuildError::missing_field("url"))?,
            workspace_ids: self.workspace_ids,
        })
    }
}
