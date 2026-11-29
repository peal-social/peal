pub use crate::prelude::*;

/// A day (UTC) of a workspace's usage: what it held when the daily snapshot ran, shortly after the day ended (00:11 UTC, or up to 12 hours later), and what happened that day. What the snapshot counts is null for a day the server took no snapshot of.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct UsageDay {
    /// The images the writing assistant made with the server's model that day, counted on a server that bills (0 elsewhere). A workspace's own image provider is not counted.
    #[serde(rename = "assistantImages")]
    #[serde(default)]
    pub assistant_images: i64,
    /// The requests sent to the writing assistant that day, as the daily snapshot copied them. Null for a day without a snapshot, today's included.
    #[serde(rename = "assistantRequests")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant_requests: Option<i64>,
    /// For the workspace that bills its billing account, on a server that bills per account: the accounts the day bills, the most connected at once that day across the account's workspaces (0 on the 31st, which is free). Null for any other workspace, and for a day not counted.
    #[serde(rename = "billableAccounts")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billable_accounts: Option<i64>,
    /// The day's posts, by platform.
    #[serde(rename = "byPlatform")]
    #[serde(default)]
    pub by_platform: Vec<PlatformPosts>,
    /// The channels the workspace itself had connected when the day's snapshot ran. Null for a day without a snapshot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channels: Option<i64>,
    /// The day, in UTC.
    #[serde(default)]
    pub day: CalendarDay,
    /// The bytes of media stored when the day's snapshot ran. Null for a day without a snapshot.
    #[serde(rename = "mediaStorage")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_storage: Option<i64>,
    /// The workspace's members when the day's snapshot ran. Null for a day without a snapshot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub members: Option<i64>,
    /// The inbox messages the workspace sent that day, comment replies included, counted on a server that bills (0 elsewhere). A message that never went out is not counted.
    #[serde(rename = "outboundMessages")]
    #[serde(default)]
    pub outbound_messages: i64,
    /// The posts that went out that day, one per channel. A thread is one.
    #[serde(rename = "publishedPosts")]
    #[serde(default)]
    pub published_posts: i64,
}

impl UsageDay {
    pub fn builder() -> UsageDayBuilder {
        <UsageDayBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct UsageDayBuilder {
    assistant_images: Option<i64>,
    assistant_requests: Option<i64>,
    billable_accounts: Option<i64>,
    by_platform: Option<Vec<PlatformPosts>>,
    channels: Option<i64>,
    day: Option<CalendarDay>,
    media_storage: Option<i64>,
    members: Option<i64>,
    outbound_messages: Option<i64>,
    published_posts: Option<i64>,
}

impl UsageDayBuilder {
    pub fn assistant_images(mut self, value: i64) -> Self {
        self.assistant_images = Some(value);
        self
    }

    pub fn assistant_requests(mut self, value: i64) -> Self {
        self.assistant_requests = Some(value);
        self
    }

    pub fn billable_accounts(mut self, value: i64) -> Self {
        self.billable_accounts = Some(value);
        self
    }

    pub fn by_platform(mut self, value: Vec<PlatformPosts>) -> Self {
        self.by_platform = Some(value);
        self
    }

    pub fn channels(mut self, value: i64) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn day(mut self, value: CalendarDay) -> Self {
        self.day = Some(value);
        self
    }

    pub fn media_storage(mut self, value: i64) -> Self {
        self.media_storage = Some(value);
        self
    }

    pub fn members(mut self, value: i64) -> Self {
        self.members = Some(value);
        self
    }

    pub fn outbound_messages(mut self, value: i64) -> Self {
        self.outbound_messages = Some(value);
        self
    }

    pub fn published_posts(mut self, value: i64) -> Self {
        self.published_posts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`UsageDay`].
    /// This method will fail if any of the following fields are not set:
    /// - [`assistant_images`](UsageDayBuilder::assistant_images)
    /// - [`by_platform`](UsageDayBuilder::by_platform)
    /// - [`day`](UsageDayBuilder::day)
    /// - [`outbound_messages`](UsageDayBuilder::outbound_messages)
    /// - [`published_posts`](UsageDayBuilder::published_posts)
    pub fn build(self) -> Result<UsageDay, BuildError> {
        Ok(UsageDay {
            assistant_images: self
                .assistant_images
                .ok_or_else(|| BuildError::missing_field("assistant_images"))?,
            assistant_requests: self.assistant_requests,
            billable_accounts: self.billable_accounts,
            by_platform: self
                .by_platform
                .ok_or_else(|| BuildError::missing_field("by_platform"))?,
            channels: self.channels,
            day: self.day.ok_or_else(|| BuildError::missing_field("day"))?,
            media_storage: self.media_storage,
            members: self.members,
            outbound_messages: self
                .outbound_messages
                .ok_or_else(|| BuildError::missing_field("outbound_messages"))?,
            published_posts: self
                .published_posts
                .ok_or_else(|| BuildError::missing_field("published_posts"))?,
        })
    }
}
