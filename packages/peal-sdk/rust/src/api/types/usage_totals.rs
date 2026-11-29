pub use crate::prelude::*;

/// A period's usage, added up.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct UsageTotals {
    /// The days' `assistantImages` added up.
    #[serde(rename = "assistantImages")]
    #[serde(default)]
    pub assistant_images: i64,
    /// The days' `billableAccounts` added up: the account-days per-account pricing bills over the period. Null when no day has them.
    #[serde(rename = "billableAccountDays")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billable_account_days: Option<i64>,
    /// The period's posts, by platform.
    #[serde(rename = "byPlatform")]
    #[serde(default)]
    pub by_platform: Vec<PlatformPosts>,
    /// The days' `channels` added up, the days without a snapshot left out.
    #[serde(rename = "channelDays")]
    #[serde(default)]
    pub channel_days: i64,
    /// How many days `channelDays` counts.
    #[serde(rename = "daysCounted")]
    #[serde(default)]
    pub days_counted: i64,
    /// The managed ads counted active over the period, on a server that bills (0 elsewhere): each ad counts once in a calendar month, on the day a sync first saw it delivering or in review.
    #[serde(rename = "managedAds")]
    #[serde(default)]
    pub managed_ads: i64,
    /// The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.
    #[serde(rename = "meteredPosts")]
    #[serde(default)]
    pub metered_posts: Vec<MeteredPosts>,
    /// The days' `outboundMessages` added up.
    #[serde(rename = "outboundMessages")]
    #[serde(default)]
    pub outbound_messages: i64,
    /// The days' `publishedPosts` added up.
    #[serde(rename = "publishedPosts")]
    #[serde(default)]
    pub published_posts: i64,
}

impl UsageTotals {
    pub fn builder() -> UsageTotalsBuilder {
        <UsageTotalsBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct UsageTotalsBuilder {
    assistant_images: Option<i64>,
    billable_account_days: Option<i64>,
    by_platform: Option<Vec<PlatformPosts>>,
    channel_days: Option<i64>,
    days_counted: Option<i64>,
    managed_ads: Option<i64>,
    metered_posts: Option<Vec<MeteredPosts>>,
    outbound_messages: Option<i64>,
    published_posts: Option<i64>,
}

impl UsageTotalsBuilder {
    pub fn assistant_images(mut self, value: i64) -> Self {
        self.assistant_images = Some(value);
        self
    }

    pub fn billable_account_days(mut self, value: i64) -> Self {
        self.billable_account_days = Some(value);
        self
    }

    pub fn by_platform(mut self, value: Vec<PlatformPosts>) -> Self {
        self.by_platform = Some(value);
        self
    }

    pub fn channel_days(mut self, value: i64) -> Self {
        self.channel_days = Some(value);
        self
    }

    pub fn days_counted(mut self, value: i64) -> Self {
        self.days_counted = Some(value);
        self
    }

    pub fn managed_ads(mut self, value: i64) -> Self {
        self.managed_ads = Some(value);
        self
    }

    pub fn metered_posts(mut self, value: Vec<MeteredPosts>) -> Self {
        self.metered_posts = Some(value);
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

    /// Consumes the builder and constructs a [`UsageTotals`].
    /// This method will fail if any of the following fields are not set:
    /// - [`assistant_images`](UsageTotalsBuilder::assistant_images)
    /// - [`by_platform`](UsageTotalsBuilder::by_platform)
    /// - [`channel_days`](UsageTotalsBuilder::channel_days)
    /// - [`days_counted`](UsageTotalsBuilder::days_counted)
    /// - [`managed_ads`](UsageTotalsBuilder::managed_ads)
    /// - [`metered_posts`](UsageTotalsBuilder::metered_posts)
    /// - [`outbound_messages`](UsageTotalsBuilder::outbound_messages)
    /// - [`published_posts`](UsageTotalsBuilder::published_posts)
    pub fn build(self) -> Result<UsageTotals, BuildError> {
        Ok(UsageTotals {
            assistant_images: self
                .assistant_images
                .ok_or_else(|| BuildError::missing_field("assistant_images"))?,
            billable_account_days: self.billable_account_days,
            by_platform: self
                .by_platform
                .ok_or_else(|| BuildError::missing_field("by_platform"))?,
            channel_days: self
                .channel_days
                .ok_or_else(|| BuildError::missing_field("channel_days"))?,
            days_counted: self
                .days_counted
                .ok_or_else(|| BuildError::missing_field("days_counted"))?,
            managed_ads: self
                .managed_ads
                .ok_or_else(|| BuildError::missing_field("managed_ads"))?,
            metered_posts: self
                .metered_posts
                .ok_or_else(|| BuildError::missing_field("metered_posts"))?,
            outbound_messages: self
                .outbound_messages
                .ok_or_else(|| BuildError::missing_field("outbound_messages"))?,
            published_posts: self
                .published_posts
                .ok_or_else(|| BuildError::missing_field("published_posts"))?,
        })
    }
}
