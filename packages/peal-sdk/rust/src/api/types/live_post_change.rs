pub use crate::prelude::*;

/// A change asked of a post that is live on one channel: `unpublish` deletes every part of it from the platform, the last part of a thread first; `edit` replaces the text of one part. It never holds an edit's text.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct LivePostChange {
    /// True when the platform no longer had a part, as when it was deleted there before. Left out until a part was found so.
    #[serde(rename = "alreadyGone")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub already_gone: Option<bool>,
    /// Why it failed: `unavailable`, `rateLimited`, `channelUnavailable`, or the platform's own code, such as `postGone` when the platform no longer has the post. Null unless its status is `failed`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// When it ended, done or failed, in UTC (ISO 8601). Null while it is pending.
    #[serde(rename = "finishedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub finished_at: Option<DateTime<FixedOffset>>,
    /// The change's id.
    #[serde(default)]
    pub id: String,
    /// What the change does.
    pub kind: LivePostChangeKind,
    /// How many parts are still to delete, or to edit: 0 once done. An edit has 1 until it is done.
    #[serde(rename = "partsLeft")]
    #[serde(default)]
    pub parts_left: i64,
    /// The post's id.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// When the change was asked for, in UTC (ISO 8601).
    #[serde(rename = "requestedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub requested_at: DateTime<FixedOffset>,
    /// Where the change stands.
    pub status: LivePostChangeStatus,
    /// The id of the post's target on the channel it changes.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
}

impl LivePostChange {
    pub fn builder() -> LivePostChangeBuilder {
        <LivePostChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LivePostChangeBuilder {
    already_gone: Option<bool>,
    code: Option<String>,
    finished_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    kind: Option<LivePostChangeKind>,
    parts_left: Option<i64>,
    post_id: Option<String>,
    requested_at: Option<DateTime<FixedOffset>>,
    status: Option<LivePostChangeStatus>,
    target_id: Option<String>,
}

impl LivePostChangeBuilder {
    pub fn already_gone(mut self, value: bool) -> Self {
        self.already_gone = Some(value);
        self
    }

    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn finished_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.finished_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn kind(mut self, value: LivePostChangeKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn parts_left(mut self, value: i64) -> Self {
        self.parts_left = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn requested_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.requested_at = Some(value);
        self
    }

    pub fn status(mut self, value: LivePostChangeStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`LivePostChange`].
    /// This method will fail if any of the following fields are not set:
    /// - [`id`](LivePostChangeBuilder::id)
    /// - [`kind`](LivePostChangeBuilder::kind)
    /// - [`parts_left`](LivePostChangeBuilder::parts_left)
    /// - [`post_id`](LivePostChangeBuilder::post_id)
    /// - [`requested_at`](LivePostChangeBuilder::requested_at)
    /// - [`status`](LivePostChangeBuilder::status)
    /// - [`target_id`](LivePostChangeBuilder::target_id)
    pub fn build(self) -> Result<LivePostChange, BuildError> {
        Ok(LivePostChange {
            already_gone: self.already_gone,
            code: self.code,
            finished_at: self.finished_at,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            parts_left: self
                .parts_left
                .ok_or_else(|| BuildError::missing_field("parts_left"))?,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            requested_at: self
                .requested_at
                .ok_or_else(|| BuildError::missing_field("requested_at"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
        })
    }
}
