pub use crate::prelude::*;

/// A post on one of its channels, called a target: its status there, its parts, and how it went.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PostTarget {
    /// The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// True when someone took the channel off the post before it went out (`posts.removeTarget`): the target is `cancelled`, and the post goes out on its other channels. Left out otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dropped: Option<bool>,
    /// When Peal last replaced the text of one of its parts on the platform, at someone's request (`posts.editTarget`), in UTC (ISO 8601). Null until then.
    #[serde(rename = "editedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub edited_at: Option<DateTime<FixedOffset>>,
    /// Why it failed. Null unless its status is `failed`.
    #[serde(rename = "failureReason")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure_reason: Option<FailureReason>,
    /// The target's id.
    #[serde(default)]
    pub id: String,
    /// True when it went live private on the platform, although asked to show it to more people (YouTube). Left out otherwise.
    #[serde(rename = "keptPrivate")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept_private: Option<bool>,
    /// What the post says that only the channel's platform knows, such as a YouTube title. Null on platforms that take none, or while a draft has none yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<TargetOptions>,
    /// Its parts on the channel, and those that are live.
    #[serde(default)]
    pub parts: TargetParts,
    /// True when a member published it without the parts that did not go out after its first, such as a first comment (`posts.leaveOutRest`): it is the parts in `parts.live`. Left out otherwise.
    #[serde(rename = "partsLeftOut")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts_left_out: Option<bool>,
    /// Its address on the platform, its first part's, once the target is published. Null when neither the platform nor the member who confirmed it gave one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// When it went live, in UTC (ISO 8601). Null until it has.
    #[serde(rename = "publishedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub published_at: Option<DateTime<FixedOffset>>,
    /// When Peal deleted every part of it from the platform, at someone's request (`posts.unpublishTarget`), in UTC (ISO 8601). The target stays `published`, as it did go out, and keeps its permalink as a record. Null while it is there.
    #[serde(rename = "removedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub removed_at: Option<DateTime<FixedOffset>>,
    /// How many times it was sent: 1, and one more for each repost.
    #[serde(default)]
    pub round: i64,
    /// Where the post is on this channel.
    pub status: PostTargetStatus,
    /// True when it went live without the thumbnail its options named, because the channel may not set custom thumbnails or the platform refused the image (YouTube). Left out otherwise.
    #[serde(rename = "thumbnailNotSet")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_not_set: Option<bool>,
    /// Why Peal cannot tell whether it went out. Null unless its status is `unconfirmed`.
    #[serde(rename = "unconfirmedReason")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unconfirmed_reason: Option<UnconfirmedReason>,
}

impl PostTarget {
    pub fn builder() -> PostTargetBuilder {
        <PostTargetBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostTargetBuilder {
    channel_id: Option<String>,
    dropped: Option<bool>,
    edited_at: Option<DateTime<FixedOffset>>,
    failure_reason: Option<FailureReason>,
    id: Option<String>,
    kept_private: Option<bool>,
    options: Option<TargetOptions>,
    parts: Option<TargetParts>,
    parts_left_out: Option<bool>,
    permalink: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
    removed_at: Option<DateTime<FixedOffset>>,
    round: Option<i64>,
    status: Option<PostTargetStatus>,
    thumbnail_not_set: Option<bool>,
    unconfirmed_reason: Option<UnconfirmedReason>,
}

impl PostTargetBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn dropped(mut self, value: bool) -> Self {
        self.dropped = Some(value);
        self
    }

    pub fn edited_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.edited_at = Some(value);
        self
    }

    pub fn failure_reason(mut self, value: FailureReason) -> Self {
        self.failure_reason = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn kept_private(mut self, value: bool) -> Self {
        self.kept_private = Some(value);
        self
    }

    pub fn options(mut self, value: TargetOptions) -> Self {
        self.options = Some(value);
        self
    }

    pub fn parts(mut self, value: TargetParts) -> Self {
        self.parts = Some(value);
        self
    }

    pub fn parts_left_out(mut self, value: bool) -> Self {
        self.parts_left_out = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    pub fn removed_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.removed_at = Some(value);
        self
    }

    pub fn round(mut self, value: i64) -> Self {
        self.round = Some(value);
        self
    }

    pub fn status(mut self, value: PostTargetStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn thumbnail_not_set(mut self, value: bool) -> Self {
        self.thumbnail_not_set = Some(value);
        self
    }

    pub fn unconfirmed_reason(mut self, value: UnconfirmedReason) -> Self {
        self.unconfirmed_reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostTarget`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](PostTargetBuilder::channel_id)
    /// - [`id`](PostTargetBuilder::id)
    /// - [`parts`](PostTargetBuilder::parts)
    /// - [`round`](PostTargetBuilder::round)
    /// - [`status`](PostTargetBuilder::status)
    pub fn build(self) -> Result<PostTarget, BuildError> {
        Ok(PostTarget {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            dropped: self.dropped,
            edited_at: self.edited_at,
            failure_reason: self.failure_reason,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kept_private: self.kept_private,
            options: self.options,
            parts: self
                .parts
                .ok_or_else(|| BuildError::missing_field("parts"))?,
            parts_left_out: self.parts_left_out,
            permalink: self.permalink,
            published_at: self.published_at,
            removed_at: self.removed_at,
            round: self
                .round
                .ok_or_else(|| BuildError::missing_field("round"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            thumbnail_not_set: self.thumbnail_not_set,
            unconfirmed_reason: self.unconfirmed_reason,
        })
    }
}
