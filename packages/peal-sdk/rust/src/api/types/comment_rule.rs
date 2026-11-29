pub use crate::prelude::*;

/// A rule that answers comments holding a keyword, by itself.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CommentRule {
    /// The id of the channel whose posts' comments the rule answers. Null for a post's rule.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// What each channel the rule answers on can carry.
    #[serde(default)]
    pub channels: Vec<ChannelCommentRule>,
    /// When the rule was started, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// Why the rule ended. Null while it is active or paused.
    #[serde(rename = "endedReason")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_reason: Option<CommentRuleEndReason>,
    /// Whether the rule holds a private reply, whoever reads it. Changing its keywords or reply, or setting it going again, then needs engagement:message.
    #[serde(rename = "holdsPrivateReply")]
    #[serde(default)]
    pub holds_private_reply: bool,
    /// The comment rule's id.
    #[serde(default)]
    pub id: String,
    /// The words the rule listens for, as it matches them: lower case, without accents.
    #[serde(default)]
    pub keywords: Vec<String>,
    /// The latest comments the rule matched, newest first, 20 at most, with what came of each.
    #[serde(default)]
    pub matches: Vec<CommentRuleMatch>,
    /// The id of the post whose comments the rule answers. Null for a channel's rule.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// The private message sent to the author of each comment the rule answered in public, once that reply is out, where a channel can carry it. Null when the rule has none, and to a reader who may not read private replies.
    #[serde(rename = "privateReply")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_reply: Option<String>,
    /// The public reply the rule sends.
    #[serde(default)]
    pub reply: String,
    /// The user id of the member who started the rule. Null for an API key, and once they left Peal.
    #[serde(rename = "startedBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_by: Option<String>,
    /// Where the rule stands.
    pub status: CommentRuleStatus,
}

impl CommentRule {
    pub fn builder() -> CommentRuleBuilder {
        <CommentRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CommentRuleBuilder {
    channel_id: Option<String>,
    channels: Option<Vec<ChannelCommentRule>>,
    created_at: Option<DateTime<FixedOffset>>,
    ended_reason: Option<CommentRuleEndReason>,
    holds_private_reply: Option<bool>,
    id: Option<String>,
    keywords: Option<Vec<String>>,
    matches: Option<Vec<CommentRuleMatch>>,
    post_id: Option<String>,
    private_reply: Option<String>,
    reply: Option<String>,
    started_by: Option<String>,
    status: Option<CommentRuleStatus>,
}

impl CommentRuleBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn channels(mut self, value: Vec<ChannelCommentRule>) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn ended_reason(mut self, value: CommentRuleEndReason) -> Self {
        self.ended_reason = Some(value);
        self
    }

    pub fn holds_private_reply(mut self, value: bool) -> Self {
        self.holds_private_reply = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn keywords(mut self, value: Vec<String>) -> Self {
        self.keywords = Some(value);
        self
    }

    pub fn matches(mut self, value: Vec<CommentRuleMatch>) -> Self {
        self.matches = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn private_reply(mut self, value: impl Into<String>) -> Self {
        self.private_reply = Some(value.into());
        self
    }

    pub fn reply(mut self, value: impl Into<String>) -> Self {
        self.reply = Some(value.into());
        self
    }

    pub fn started_by(mut self, value: impl Into<String>) -> Self {
        self.started_by = Some(value.into());
        self
    }

    pub fn status(mut self, value: CommentRuleStatus) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CommentRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channels`](CommentRuleBuilder::channels)
    /// - [`created_at`](CommentRuleBuilder::created_at)
    /// - [`holds_private_reply`](CommentRuleBuilder::holds_private_reply)
    /// - [`id`](CommentRuleBuilder::id)
    /// - [`keywords`](CommentRuleBuilder::keywords)
    /// - [`matches`](CommentRuleBuilder::matches)
    /// - [`reply`](CommentRuleBuilder::reply)
    /// - [`status`](CommentRuleBuilder::status)
    pub fn build(self) -> Result<CommentRule, BuildError> {
        Ok(CommentRule {
            channel_id: self.channel_id,
            channels: self
                .channels
                .ok_or_else(|| BuildError::missing_field("channels"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            ended_reason: self.ended_reason,
            holds_private_reply: self
                .holds_private_reply
                .ok_or_else(|| BuildError::missing_field("holds_private_reply"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            keywords: self
                .keywords
                .ok_or_else(|| BuildError::missing_field("keywords"))?,
            matches: self
                .matches
                .ok_or_else(|| BuildError::missing_field("matches"))?,
            post_id: self.post_id,
            private_reply: self.private_reply,
            reply: self
                .reply
                .ok_or_else(|| BuildError::missing_field("reply"))?,
            started_by: self.started_by,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
        })
    }
}
