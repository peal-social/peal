pub use crate::prelude::*;

/// A public answer to a review, sent from Peal as the location. A review holds one reply on the platform: a new one replaces it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxReviewReply {
    /// The user id of the member who wrote it. Null for an API key, and once their account is closed.
    #[serde(rename = "authorId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    /// When the reply was written, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The reply's id.
    #[serde(default)]
    pub id: String,
    /// Why it failed or is unconfirmed. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<InboxReviewReplyReason>,
    /// The id of the review it answers.
    #[serde(rename = "reviewId")]
    #[serde(default)]
    pub review_id: String,
    /// When it was sent, failed, left unconfirmed or withdrawn, in UTC (ISO 8601). Null while it is on its way.
    #[serde(rename = "settledAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub settled_at: Option<DateTime<FixedOffset>>,
    /// Where the reply stands.
    pub status: InboxReplyStatus,
    /// The reply, in plain text.
    #[serde(default)]
    pub text: String,
    /// The id of the location's thread.
    #[serde(rename = "threadId")]
    #[serde(default)]
    pub thread_id: String,
}

impl InboxReviewReply {
    pub fn builder() -> InboxReviewReplyBuilder {
        <InboxReviewReplyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxReviewReplyBuilder {
    author_id: Option<String>,
    created_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    reason: Option<InboxReviewReplyReason>,
    review_id: Option<String>,
    settled_at: Option<DateTime<FixedOffset>>,
    status: Option<InboxReplyStatus>,
    text: Option<String>,
    thread_id: Option<String>,
}

impl InboxReviewReplyBuilder {
    pub fn author_id(mut self, value: impl Into<String>) -> Self {
        self.author_id = Some(value.into());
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

    pub fn reason(mut self, value: InboxReviewReplyReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn review_id(mut self, value: impl Into<String>) -> Self {
        self.review_id = Some(value.into());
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

    /// Consumes the builder and constructs a [`InboxReviewReply`].
    /// This method will fail if any of the following fields are not set:
    /// - [`created_at`](InboxReviewReplyBuilder::created_at)
    /// - [`id`](InboxReviewReplyBuilder::id)
    /// - [`review_id`](InboxReviewReplyBuilder::review_id)
    /// - [`status`](InboxReviewReplyBuilder::status)
    /// - [`text`](InboxReviewReplyBuilder::text)
    /// - [`thread_id`](InboxReviewReplyBuilder::thread_id)
    pub fn build(self) -> Result<InboxReviewReply, BuildError> {
        Ok(InboxReviewReply {
            author_id: self.author_id,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            reason: self.reason,
            review_id: self
                .review_id
                .ok_or_else(|| BuildError::missing_field("review_id"))?,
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
