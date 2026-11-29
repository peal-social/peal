pub use crate::prelude::*;

/// A public answer to a comment, sent from Peal as the channel's account.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxReply {
    /// The user id of the member who wrote it. Null for an API key, and once their account is closed.
    #[serde(rename = "authorId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    /// The id of the comment it answers.
    #[serde(rename = "commentId")]
    #[serde(default)]
    pub comment_id: String,
    /// When the reply was written, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The reply's id.
    #[serde(default)]
    pub id: String,
    /// The reply's address on the platform, once sent, when the platform gave one. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// Why it failed or is unconfirmed. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<InboxReplyReason>,
    /// When it was sent, failed, left unconfirmed or withdrawn, in UTC (ISO 8601). Null while it is on its way.
    #[serde(rename = "settledAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub settled_at: Option<DateTime<FixedOffset>>,
    /// Where the reply stands.
    pub status: InboxReplyStatus,
    /// The text as it went out. On Mastodon, it starts with the mention of the person answered.
    #[serde(default)]
    pub text: String,
    /// The id of the thread the reply is in.
    #[serde(rename = "threadId")]
    #[serde(default)]
    pub thread_id: String,
}

impl InboxReply {
    pub fn builder() -> InboxReplyBuilder {
        <InboxReplyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxReplyBuilder {
    author_id: Option<String>,
    comment_id: Option<String>,
    created_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    permalink: Option<String>,
    reason: Option<InboxReplyReason>,
    settled_at: Option<DateTime<FixedOffset>>,
    status: Option<InboxReplyStatus>,
    text: Option<String>,
    thread_id: Option<String>,
}

impl InboxReplyBuilder {
    pub fn author_id(mut self, value: impl Into<String>) -> Self {
        self.author_id = Some(value.into());
        self
    }

    pub fn comment_id(mut self, value: impl Into<String>) -> Self {
        self.comment_id = Some(value.into());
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

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn reason(mut self, value: InboxReplyReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn settled_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.settled_at = Some(value);
        self
    }

    pub fn status(mut self, value: InboxReplyStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    pub fn thread_id(mut self, value: impl Into<String>) -> Self {
        self.thread_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`InboxReply`].
    /// This method will fail if any of the following fields are not set:
    /// - [`comment_id`](InboxReplyBuilder::comment_id)
    /// - [`created_at`](InboxReplyBuilder::created_at)
    /// - [`id`](InboxReplyBuilder::id)
    /// - [`status`](InboxReplyBuilder::status)
    /// - [`text`](InboxReplyBuilder::text)
    /// - [`thread_id`](InboxReplyBuilder::thread_id)
    pub fn build(self) -> Result<InboxReply, BuildError> {
        Ok(InboxReply {
            author_id: self.author_id,
            comment_id: self
                .comment_id
                .ok_or_else(|| BuildError::missing_field("comment_id"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            permalink: self.permalink,
            reason: self.reason,
            settled_at: self.settled_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
            thread_id: self
                .thread_id
                .ok_or_else(|| BuildError::missing_field("thread_id"))?,
        })
    }
}
