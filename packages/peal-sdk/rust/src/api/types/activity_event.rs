pub use crate::prelude::*;

/// One request that asked to change something in the workspace, as its activity log keeps it. Metadata only: never what the request or its answer carried.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ActivityEvent {
    /// Who asked.
    pub actor: ActivityActor,
    /// The key or the OAuth client the request came through. Null for a person in the web app, and on an event whose member closed their account since.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub application: Option<ActivityApplication>,
    /// The error's `code` when the request was refused or failed. Null when it succeeded.
    #[serde(rename = "errorCode")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    /// The event's id.
    #[serde(default)]
    pub id: String,
    /// Whether staff acting as the member asked.
    #[serde(default)]
    pub impersonated: bool,
    /// The ids the request's path named, by name (`postId`, `channelId`).
    #[serde(rename = "objectIds")]
    #[serde(default)]
    pub object_ids: HashMap<String, String>,
    /// When the request was made, in UTC (ISO 8601).
    #[serde(rename = "occurredAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub occurred_at: DateTime<FixedOffset>,
    /// What was asked: the endpoint, as `group.endpoint` (`posts.schedule`), the MCP tool, as `mcp.<tool>` (`mcp.create_draft`), or the sign-in service's route, as `auth:<path>` (`auth:/organization/remove-member`).
    #[serde(default)]
    pub operation: String,
    /// The request's id, as its `X-Request-Id` header gave it. Null when it had none.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The HTTP status answered. Null when there is none, as for an MCP tool call.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<i64>,
    /// How the request authenticated.
    pub via: ActivityVia,
}

impl ActivityEvent {
    pub fn builder() -> ActivityEventBuilder {
        <ActivityEventBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ActivityEventBuilder {
    actor: Option<ActivityActor>,
    application: Option<ActivityApplication>,
    error_code: Option<String>,
    id: Option<String>,
    impersonated: Option<bool>,
    object_ids: Option<HashMap<String, String>>,
    occurred_at: Option<DateTime<FixedOffset>>,
    operation: Option<String>,
    request_id: Option<String>,
    status: Option<i64>,
    via: Option<ActivityVia>,
}

impl ActivityEventBuilder {
    pub fn actor(mut self, value: ActivityActor) -> Self {
        self.actor = Some(value);
        self
    }

    pub fn application(mut self, value: ActivityApplication) -> Self {
        self.application = Some(value);
        self
    }

    pub fn error_code(mut self, value: impl Into<String>) -> Self {
        self.error_code = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn impersonated(mut self, value: bool) -> Self {
        self.impersonated = Some(value);
        self
    }

    pub fn object_ids(mut self, value: HashMap<String, String>) -> Self {
        self.object_ids = Some(value);
        self
    }

    pub fn occurred_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.occurred_at = Some(value);
        self
    }

    pub fn operation(mut self, value: impl Into<String>) -> Self {
        self.operation = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn status(mut self, value: i64) -> Self {
        self.status = Some(value);
        self
    }

    pub fn via(mut self, value: ActivityVia) -> Self {
        self.via = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ActivityEvent`].
    /// This method will fail if any of the following fields are not set:
    /// - [`actor`](ActivityEventBuilder::actor)
    /// - [`id`](ActivityEventBuilder::id)
    /// - [`impersonated`](ActivityEventBuilder::impersonated)
    /// - [`object_ids`](ActivityEventBuilder::object_ids)
    /// - [`occurred_at`](ActivityEventBuilder::occurred_at)
    /// - [`operation`](ActivityEventBuilder::operation)
    /// - [`via`](ActivityEventBuilder::via)
    pub fn build(self) -> Result<ActivityEvent, BuildError> {
        Ok(ActivityEvent {
            actor: self
                .actor
                .ok_or_else(|| BuildError::missing_field("actor"))?,
            application: self.application,
            error_code: self.error_code,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            impersonated: self
                .impersonated
                .ok_or_else(|| BuildError::missing_field("impersonated"))?,
            object_ids: self
                .object_ids
                .ok_or_else(|| BuildError::missing_field("object_ids"))?,
            occurred_at: self
                .occurred_at
                .ok_or_else(|| BuildError::missing_field("occurred_at"))?,
            operation: self
                .operation
                .ok_or_else(|| BuildError::missing_field("operation"))?,
            request_id: self.request_id,
            status: self.status,
            via: self.via.ok_or_else(|| BuildError::missing_field("via"))?,
        })
    }
}
