pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PostsListQueryRequest {
    /// Only the posts this user created, by the user's id.
    #[serde(rename = "authorId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    /// Only the posts with a target on this channel. The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// Only the posts created this way: `web`, `apiKey` or `application`.
    #[serde(rename = "createdVia")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_via: Option<PostOriginVia>,
    /// Where the page starts: the `nextCursor` of the page before, sent with the same filters and sort. Left out, the first page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Only the posts scheduled at or after this instant, in UTC (ISO 8601). Leaves out posts without a time.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub from: Option<DateTime<FixedOffset>>,
    /// How many posts to answer, from 1 to 100. 20 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Only the finished posts that ended this way.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<PostOutcome>,
    /// Only the posts with a target on a connected channel of this platform.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<Platform>,
    /// Only the posts this queue placed, by the queue's id.
    #[serde(rename = "queueId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_id: Option<String>,
    /// Only the posts this recycling rule made, by the rule's id.
    #[serde(rename = "recyclingId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recycling_id: Option<String>,
    /// `true`: only the posts Peal deleted from at least one channel's platform. `false`: only the posts deleted from none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub removed: Option<ListPostsRequestRemoved>,
    /// How the posts are ordered. `createdDesc` when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort: Option<PostSort>,
    /// Only the posts in this status.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<PostStatus>,
    /// Only the posts filed under this tag, by the tag's id, as `posts.tags.list` answers it.
    #[serde(rename = "tagId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag_id: Option<String>,
    /// Only the posts scheduled before this instant, excluded, in UTC (ISO 8601). Leaves out posts without a time.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub to: Option<DateTime<FixedOffset>>,
}

impl PostsListQueryRequest {
    pub fn builder() -> PostsListQueryRequestBuilder {
        <PostsListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostsListQueryRequestBuilder {
    author_id: Option<String>,
    channel_id: Option<String>,
    created_via: Option<PostOriginVia>,
    cursor: Option<String>,
    from: Option<DateTime<FixedOffset>>,
    limit: Option<String>,
    outcome: Option<PostOutcome>,
    platform: Option<Platform>,
    queue_id: Option<String>,
    recycling_id: Option<String>,
    removed: Option<ListPostsRequestRemoved>,
    sort: Option<PostSort>,
    status: Option<PostStatus>,
    tag_id: Option<String>,
    to: Option<DateTime<FixedOffset>>,
}

impl PostsListQueryRequestBuilder {
    pub fn author_id(mut self, value: impl Into<String>) -> Self {
        self.author_id = Some(value.into());
        self
    }

    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn created_via(mut self, value: PostOriginVia) -> Self {
        self.created_via = Some(value);
        self
    }

    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn from(mut self, value: DateTime<FixedOffset>) -> Self {
        self.from = Some(value);
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn outcome(mut self, value: PostOutcome) -> Self {
        self.outcome = Some(value);
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn queue_id(mut self, value: impl Into<String>) -> Self {
        self.queue_id = Some(value.into());
        self
    }

    pub fn recycling_id(mut self, value: impl Into<String>) -> Self {
        self.recycling_id = Some(value.into());
        self
    }

    pub fn removed(mut self, value: ListPostsRequestRemoved) -> Self {
        self.removed = Some(value);
        self
    }

    pub fn sort(mut self, value: PostSort) -> Self {
        self.sort = Some(value);
        self
    }

    pub fn status(mut self, value: PostStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn tag_id(mut self, value: impl Into<String>) -> Self {
        self.tag_id = Some(value.into());
        self
    }

    pub fn to(mut self, value: DateTime<FixedOffset>) -> Self {
        self.to = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostsListQueryRequest`].
    pub fn build(self) -> Result<PostsListQueryRequest, BuildError> {
        Ok(PostsListQueryRequest {
            author_id: self.author_id,
            channel_id: self.channel_id,
            created_via: self.created_via,
            cursor: self.cursor,
            from: self.from,
            limit: self.limit,
            outcome: self.outcome,
            platform: self.platform,
            queue_id: self.queue_id,
            recycling_id: self.recycling_id,
            removed: self.removed,
            sort: self.sort,
            status: self.status,
            tag_id: self.tag_id,
            to: self.to,
        })
    }
}
