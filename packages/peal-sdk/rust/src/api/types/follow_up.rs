pub use crate::prelude::*;

/// What a follow-up rule armed on one channel a post went out on, and what became of it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FollowUp {
    /// When it was armed, in UTC (ISO 8601): when its post went live on the channel, or when its rule started.
    #[serde(rename = "armedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub armed_at: DateTime<FixedOffset>,
    /// The id of the channel it acts on.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The follow-up's id.
    #[serde(default)]
    pub id: String,
    /// Whether it comments or reposts.
    pub kind: FollowUpKind,
    /// The likes analytics counted when the threshold was reached; null before.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<i64>,
    /// When it is tried next, in UTC (ISO 8601), once it was put off: by the platform (unreachable, or slowing the account down), or by Peal, as its rule could not act when it was to go. Nothing goes out before then. Null unless armed and put off.
    #[serde(rename = "notBefore")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub not_before: Option<DateTime<FixedOffset>>,
    /// The comment's or the repost's public address, once sent, when the platform gives one; null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// The platform's id of the comment or the repost, once sent; null before.
    #[serde(rename = "platformPostId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform_post_id: Option<String>,
    /// The id of the post it follows up.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// Why it failed (the platform's or Peal's code), was not confirmed, expired or was cancelled; null otherwise. An expiry says `belowThreshold`, `paused`, `notApproved`, `dailyLimit`, `windowEnded` (the platform put it off until its window ended) or `notGranted` (its channel was never connected again).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// When it went out, in UTC (ISO 8601); null unless sent.
    #[serde(rename = "sentAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub sent_at: Option<DateTime<FixedOffset>>,
    /// Where the follow-up is.
    pub status: FollowUpStatus,
    /// The id of the post's target on the channel: the post's publication there.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
    /// When the likes threshold was reached, in UTC (ISO 8601); null before.
    #[serde(rename = "triggeredAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub triggered_at: Option<DateTime<FixedOffset>>,
    /// Until when it waits for the threshold, or for its channel to carry it, in UTC (ISO 8601): 7 days after the post went live. Null unless armed or waiting.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub until: Option<DateTime<FixedOffset>>,
}

impl FollowUp {
    pub fn builder() -> FollowUpBuilder {
        <FollowUpBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FollowUpBuilder {
    armed_at: Option<DateTime<FixedOffset>>,
    channel_id: Option<String>,
    id: Option<String>,
    kind: Option<FollowUpKind>,
    likes: Option<i64>,
    not_before: Option<DateTime<FixedOffset>>,
    permalink: Option<String>,
    platform_post_id: Option<String>,
    post_id: Option<String>,
    reason: Option<String>,
    sent_at: Option<DateTime<FixedOffset>>,
    status: Option<FollowUpStatus>,
    target_id: Option<String>,
    triggered_at: Option<DateTime<FixedOffset>>,
    until: Option<DateTime<FixedOffset>>,
}

impl FollowUpBuilder {
    pub fn armed_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.armed_at = Some(value);
        self
    }

    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn kind(mut self, value: FollowUpKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn likes(mut self, value: i64) -> Self {
        self.likes = Some(value);
        self
    }

    pub fn not_before(mut self, value: DateTime<FixedOffset>) -> Self {
        self.not_before = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn platform_post_id(mut self, value: impl Into<String>) -> Self {
        self.platform_post_id = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn reason(mut self, value: impl Into<String>) -> Self {
        self.reason = Some(value.into());
        self
    }

    pub fn sent_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.sent_at = Some(value);
        self
    }

    pub fn status(mut self, value: FollowUpStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    pub fn triggered_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.triggered_at = Some(value);
        self
    }

    pub fn until(mut self, value: DateTime<FixedOffset>) -> Self {
        self.until = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FollowUp`].
    /// This method will fail if any of the following fields are not set:
    /// - [`armed_at`](FollowUpBuilder::armed_at)
    /// - [`channel_id`](FollowUpBuilder::channel_id)
    /// - [`id`](FollowUpBuilder::id)
    /// - [`kind`](FollowUpBuilder::kind)
    /// - [`post_id`](FollowUpBuilder::post_id)
    /// - [`status`](FollowUpBuilder::status)
    /// - [`target_id`](FollowUpBuilder::target_id)
    pub fn build(self) -> Result<FollowUp, BuildError> {
        Ok(FollowUp {
            armed_at: self
                .armed_at
                .ok_or_else(|| BuildError::missing_field("armed_at"))?,
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            likes: self.likes,
            not_before: self.not_before,
            permalink: self.permalink,
            platform_post_id: self.platform_post_id,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            reason: self.reason,
            sent_at: self.sent_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
            triggered_at: self.triggered_at,
            until: self.until,
        })
    }
}
