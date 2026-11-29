pub use crate::prelude::*;

/// The comments under one post that went live on one channel.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxThread {
    /// The id of the channel the post went live on.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// Why Peal no longer reads the thread's comments. Null while it reads them.
    #[serde(rename = "collectionEnded")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection_ended: Option<InboxCollectionEnd>,
    /// How many of the thread's comments the platform still shows.
    #[serde(default)]
    pub comments: i64,
    /// The thread's id.
    #[serde(default)]
    pub id: String,
    /// When Peal last read the thread's comments, in UTC (ISO 8601). Null before the first read.
    #[serde(rename = "lastCollectedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_collected_at: Option<DateTime<FixedOffset>>,
    /// When the latest comment the platform still shows was written, in UTC (ISO 8601). Null when there is none.
    #[serde(rename = "lastCommentAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_comment_at: Option<DateTime<FixedOffset>>,
    /// The post's address on the platform. Null when Peal does not know it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    /// The id of the post.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// When the post went live on the channel, in UTC (ISO 8601).
    #[serde(rename = "publishedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub published_at: DateTime<FixedOffset>,
    /// The id of the post's target on that channel, as the posts API lists it.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
    /// How many of the thread's comments wait for an answer.
    #[serde(default)]
    pub unanswered: i64,
}

impl InboxThread {
    pub fn builder() -> InboxThreadBuilder {
        <InboxThreadBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxThreadBuilder {
    channel_id: Option<String>,
    collection_ended: Option<InboxCollectionEnd>,
    comments: Option<i64>,
    id: Option<String>,
    last_collected_at: Option<DateTime<FixedOffset>>,
    last_comment_at: Option<DateTime<FixedOffset>>,
    permalink: Option<String>,
    post_id: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
    target_id: Option<String>,
    unanswered: Option<i64>,
}

impl InboxThreadBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn collection_ended(mut self, value: InboxCollectionEnd) -> Self {
        self.collection_ended = Some(value);
        self
    }

    pub fn comments(mut self, value: i64) -> Self {
        self.comments = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn last_collected_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_collected_at = Some(value);
        self
    }

    pub fn last_comment_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_comment_at = Some(value);
        self
    }

    pub fn permalink(mut self, value: impl Into<String>) -> Self {
        self.permalink = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    pub fn unanswered(mut self, value: i64) -> Self {
        self.unanswered = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxThread`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](InboxThreadBuilder::channel_id)
    /// - [`comments`](InboxThreadBuilder::comments)
    /// - [`id`](InboxThreadBuilder::id)
    /// - [`post_id`](InboxThreadBuilder::post_id)
    /// - [`published_at`](InboxThreadBuilder::published_at)
    /// - [`target_id`](InboxThreadBuilder::target_id)
    /// - [`unanswered`](InboxThreadBuilder::unanswered)
    pub fn build(self) -> Result<InboxThread, BuildError> {
        Ok(InboxThread {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            collection_ended: self.collection_ended,
            comments: self
                .comments
                .ok_or_else(|| BuildError::missing_field("comments"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            last_collected_at: self.last_collected_at,
            last_comment_at: self.last_comment_at,
            permalink: self.permalink,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            published_at: self
                .published_at
                .ok_or_else(|| BuildError::missing_field("published_at"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
            unanswered: self
                .unanswered
                .ok_or_else(|| BuildError::missing_field("unanswered"))?,
        })
    }
}
