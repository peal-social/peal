pub use crate::prelude::*;

/// A private message sent from Peal to a conversation, as the channel's account.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxOutgoingMessage {
    /// The user id of the member who wrote it. Null for an API key, and once their account is closed.
    #[serde(rename = "authorId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    /// The id of the conversation it went to.
    #[serde(rename = "conversationId")]
    #[serde(default)]
    pub conversation_id: String,
    /// When the message was written, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The message's id.
    #[serde(default)]
    pub id: String,
    /// The message's id on the platform. Null until it went out, and when a member confirmed it by hand.
    #[serde(rename = "platformMessageId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform_message_id: Option<String>,
    /// Why it failed or is unconfirmed. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<InboxOutgoingMessageReason>,
    /// When it was sent, failed or left unconfirmed, in UTC (ISO 8601). Null while it is on its way.
    #[serde(rename = "settledAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub settled_at: Option<DateTime<FixedOffset>>,
    /// Where the message stands.
    pub status: InboxOutgoingMessageStatus,
    /// What went out, mentions included.
    #[serde(default)]
    pub text: String,
}

impl InboxOutgoingMessage {
    pub fn builder() -> InboxOutgoingMessageBuilder {
        <InboxOutgoingMessageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxOutgoingMessageBuilder {
    author_id: Option<String>,
    conversation_id: Option<String>,
    created_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    platform_message_id: Option<String>,
    reason: Option<InboxOutgoingMessageReason>,
    settled_at: Option<DateTime<FixedOffset>>,
    status: Option<InboxOutgoingMessageStatus>,
    text: Option<String>,
}

impl InboxOutgoingMessageBuilder {
    pub fn author_id(mut self, value: impl Into<String>) -> Self {
        self.author_id = Some(value.into());
        self
    }

    pub fn conversation_id(mut self, value: impl Into<String>) -> Self {
        self.conversation_id = Some(value.into());
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn platform_message_id(mut self, value: impl Into<String>) -> Self {
        self.platform_message_id = Some(value.into());
        self
    }

    pub fn reason(mut self, value: InboxOutgoingMessageReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn settled_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.settled_at = Some(value);
        self
    }

    pub fn status(mut self, value: InboxOutgoingMessageStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`InboxOutgoingMessage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`conversation_id`](InboxOutgoingMessageBuilder::conversation_id)
    /// - [`created_at`](InboxOutgoingMessageBuilder::created_at)
    /// - [`id`](InboxOutgoingMessageBuilder::id)
    /// - [`status`](InboxOutgoingMessageBuilder::status)
    /// - [`text`](InboxOutgoingMessageBuilder::text)
    pub fn build(self) -> Result<InboxOutgoingMessage, BuildError> {
        Ok(InboxOutgoingMessage {
            author_id: self.author_id,
            conversation_id: self
                .conversation_id
                .ok_or_else(|| BuildError::missing_field("conversation_id"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            platform_message_id: self.platform_message_id,
            reason: self.reason,
            settled_at: self.settled_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
