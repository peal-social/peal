pub use crate::prelude::*;

/// A conversation whole: a page of its messages, those sent from Peal, what its channel can do, and whether the account may answer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxConversationDetail {
    /// What the conversation's channel can do with its messages.
    pub abilities: InboxMessageAbilities,
    /// The conversation.
    #[serde(default)]
    pub conversation: InboxConversation,
    /// A page of its messages as the platform gave them, oldest first: the latest, or those before `cursor`.
    #[serde(default)]
    pub messages: Vec<InboxDirectMessage>,
    /// Pass it as `cursor` for the page of older messages. Null on the oldest.
    #[serde(rename = "nextCursor")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// The channel's platform. Null once the channel was disconnected.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<Platform>,
    /// The messages sent from Peal, oldest first.
    #[serde(default)]
    pub sent: Vec<InboxOutgoingMessage>,
    /// Whether the account may answer, and until when.
    #[serde(default)]
    pub window: InboxReplyWindow,
}

impl InboxConversationDetail {
    pub fn builder() -> InboxConversationDetailBuilder {
        <InboxConversationDetailBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxConversationDetailBuilder {
    abilities: Option<InboxMessageAbilities>,
    conversation: Option<InboxConversation>,
    messages: Option<Vec<InboxDirectMessage>>,
    next_cursor: Option<String>,
    platform: Option<Platform>,
    sent: Option<Vec<InboxOutgoingMessage>>,
    window: Option<InboxReplyWindow>,
}

impl InboxConversationDetailBuilder {
    pub fn abilities(mut self, value: InboxMessageAbilities) -> Self {
        self.abilities = Some(value);
        self
    }

    pub fn conversation(mut self, value: InboxConversation) -> Self {
        self.conversation = Some(value);
        self
    }

    pub fn messages(mut self, value: Vec<InboxDirectMessage>) -> Self {
        self.messages = Some(value);
        self
    }

    pub fn next_cursor(mut self, value: impl Into<String>) -> Self {
        self.next_cursor = Some(value.into());
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn sent(mut self, value: Vec<InboxOutgoingMessage>) -> Self {
        self.sent = Some(value);
        self
    }

    pub fn window(mut self, value: InboxReplyWindow) -> Self {
        self.window = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxConversationDetail`].
    /// This method will fail if any of the following fields are not set:
    /// - [`abilities`](InboxConversationDetailBuilder::abilities)
    /// - [`conversation`](InboxConversationDetailBuilder::conversation)
    /// - [`messages`](InboxConversationDetailBuilder::messages)
    /// - [`sent`](InboxConversationDetailBuilder::sent)
    /// - [`window`](InboxConversationDetailBuilder::window)
    pub fn build(self) -> Result<InboxConversationDetail, BuildError> {
        Ok(InboxConversationDetail {
            abilities: self
                .abilities
                .ok_or_else(|| BuildError::missing_field("abilities"))?,
            conversation: self
                .conversation
                .ok_or_else(|| BuildError::missing_field("conversation"))?,
            messages: self
                .messages
                .ok_or_else(|| BuildError::missing_field("messages"))?,
            next_cursor: self.next_cursor,
            platform: self.platform,
            sent: self.sent.ok_or_else(|| BuildError::missing_field("sent"))?,
            window: self
                .window
                .ok_or_else(|| BuildError::missing_field("window"))?,
        })
    }
}
