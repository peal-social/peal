pub use crate::prelude::*;

/// A comment a rule matched, and what came of it. For a rule with a private reply, a comment it `replied` to also has `privateReplyId`, the private reply made, or `privateCode`, why none was: `waiting` for the public reply to be out; `stopped` (the rule was stopped, paused or lost its private text first); `publicReplyFailed`, `publicReplyUnconfirmed` or `publicReplyWithdrawn` (no private reply follows a public one that is not out); the channel's private ability (`messagesOff`, `noApi`, `unsupported`, `reconnect`, `textTooLong`); or the inbox's refusal, by its name (`MissingPermission` when whoever started the rule may no longer send private replies, `PrivateReplyPending` when the comment has one already, `PrivateReplyNotPossible` past the 7 days, `AllowanceReached`, and others). `privateReplyId`, `privateCode` and `privateStatus` are null to a reader who may not read private replies (engagement:readMessages and, for an application, the owner's consent).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CommentRuleMatch {
    /// The inbox's refusal, by its name, when `outcome` is `refused`. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// The id of the comment the rule matched, as the inbox shows it.
    #[serde(rename = "commentId")]
    #[serde(default)]
    pub comment_id: String,
    /// When the rule looked at the comment, in UTC (ISO 8601).
    #[serde(rename = "lookedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub looked_at: DateTime<FixedOffset>,
    /// What came of the comment.
    pub outcome: CommentRuleOutcome,
    /// Why the rule made no private reply to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
    #[serde(rename = "privateCode")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_code: Option<String>,
    /// The id of the private reply the rule made to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
    #[serde(rename = "privateReplyId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_reply_id: Option<String>,
    /// Where the private reply stands. Null when none was made, once it is purged, and to a reader who may not read private replies.
    #[serde(rename = "privateStatus")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_status: Option<CommentRulePrivateStatus>,
    /// The id of the public reply, as the inbox shows it, when `outcome` is `replied`. Null otherwise.
    #[serde(rename = "replyId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_id: Option<String>,
}

impl CommentRuleMatch {
    pub fn builder() -> CommentRuleMatchBuilder {
        <CommentRuleMatchBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CommentRuleMatchBuilder {
    code: Option<String>,
    comment_id: Option<String>,
    looked_at: Option<DateTime<FixedOffset>>,
    outcome: Option<CommentRuleOutcome>,
    private_code: Option<String>,
    private_reply_id: Option<String>,
    private_status: Option<CommentRulePrivateStatus>,
    reply_id: Option<String>,
}

impl CommentRuleMatchBuilder {
    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn comment_id(mut self, value: impl Into<String>) -> Self {
        self.comment_id = Some(value.into());
        self
    }

    pub fn looked_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.looked_at = Some(value);
        self
    }

    pub fn outcome(mut self, value: CommentRuleOutcome) -> Self {
        self.outcome = Some(value);
        self
    }

    pub fn private_code(mut self, value: impl Into<String>) -> Self {
        self.private_code = Some(value.into());
        self
    }

    pub fn private_reply_id(mut self, value: impl Into<String>) -> Self {
        self.private_reply_id = Some(value.into());
        self
    }

    pub fn private_status(mut self, value: CommentRulePrivateStatus) -> Self {
        self.private_status = Some(value);
        self
    }

    pub fn reply_id(mut self, value: impl Into<String>) -> Self {
        self.reply_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`CommentRuleMatch`].
    /// This method will fail if any of the following fields are not set:
    /// - [`comment_id`](CommentRuleMatchBuilder::comment_id)
    /// - [`looked_at`](CommentRuleMatchBuilder::looked_at)
    /// - [`outcome`](CommentRuleMatchBuilder::outcome)
    pub fn build(self) -> Result<CommentRuleMatch, BuildError> {
        Ok(CommentRuleMatch {
            code: self.code,
            comment_id: self
                .comment_id
                .ok_or_else(|| BuildError::missing_field("comment_id"))?,
            looked_at: self
                .looked_at
                .ok_or_else(|| BuildError::missing_field("looked_at"))?,
            outcome: self
                .outcome
                .ok_or_else(|| BuildError::missing_field("outcome"))?,
            private_code: self.private_code,
            private_reply_id: self.private_reply_id,
            private_status: self.private_status,
            reply_id: self.reply_id,
        })
    }
}
