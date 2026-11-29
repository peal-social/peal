pub use crate::prelude::*;

/// A private conversation of a channel's account with other accounts.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxConversation {
    /// The id of the channel whose account is in the conversation.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The conversation's id.
    #[serde(default)]
    pub id: String,
    /// When someone other than the account last wrote, in UTC (ISO 8601). Null when nobody did in the messages Peal keeps.
    #[serde(rename = "lastIncomingAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_incoming_at: Option<DateTime<FixedOffset>>,
    /// When the latest message was sent, in UTC (ISO 8601).
    #[serde(rename = "lastMessageAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub last_message_at: DateTime<FixedOffset>,
    /// How many of its messages Peal keeps, from anyone.
    #[serde(default)]
    pub messages: i64,
    /// The other accounts in the conversation.
    #[serde(default)]
    pub participants: Vec<InboxParticipant>,
    /// When a member last read or answered the conversation, in UTC (ISO 8601). Null if nobody did.
    #[serde(rename = "readAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub read_at: Option<DateTime<FixedOffset>>,
    /// Whether the account has yet to accept the conversation on the platform. Answering accepts it.
    #[serde(default)]
    pub request: bool,
    /// Whether someone wrote since a member last read or answered it.
    #[serde(default)]
    pub unread: bool,
}

impl InboxConversation {
    pub fn builder() -> InboxConversationBuilder {
        <InboxConversationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxConversationBuilder {
    channel_id: Option<String>,
    id: Option<String>,
    last_incoming_at: Option<DateTime<FixedOffset>>,
    last_message_at: Option<DateTime<FixedOffset>>,
    messages: Option<i64>,
    participants: Option<Vec<InboxParticipant>>,
    read_at: Option<DateTime<FixedOffset>>,
    request: Option<bool>,
    unread: Option<bool>,
}

impl InboxConversationBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn last_incoming_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_incoming_at = Some(value);
        self
    }

    pub fn last_message_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_message_at = Some(value);
        self
    }

    pub fn messages(mut self, value: i64) -> Self {
        self.messages = Some(value);
        self
    }

    pub fn participants(mut self, value: Vec<InboxParticipant>) -> Self {
        self.participants = Some(value);
        self
    }

    pub fn read_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.read_at = Some(value);
        self
    }

    pub fn request(mut self, value: bool) -> Self {
        self.request = Some(value);
        self
    }

    pub fn unread(mut self, value: bool) -> Self {
        self.unread = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxConversation`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](InboxConversationBuilder::channel_id)
    /// - [`id`](InboxConversationBuilder::id)
    /// - [`last_message_at`](InboxConversationBuilder::last_message_at)
    /// - [`messages`](InboxConversationBuilder::messages)
    /// - [`participants`](InboxConversationBuilder::participants)
    /// - [`request`](InboxConversationBuilder::request)
    /// - [`unread`](InboxConversationBuilder::unread)
    pub fn build(self) -> Result<InboxConversation, BuildError> {
        Ok(InboxConversation {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            last_incoming_at: self.last_incoming_at,
            last_message_at: self
                .last_message_at
                .ok_or_else(|| BuildError::missing_field("last_message_at"))?,
            messages: self
                .messages
                .ok_or_else(|| BuildError::missing_field("messages"))?,
            participants: self
                .participants
                .ok_or_else(|| BuildError::missing_field("participants"))?,
            read_at: self.read_at,
            request: self
                .request
                .ok_or_else(|| BuildError::missing_field("request"))?,
            unread: self
                .unread
                .ok_or_else(|| BuildError::missing_field("unread"))?,
        })
    }
}
