pub use crate::prelude::*;

/// The reviews of one location, the account a Google Business Profile channel posts as.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InboxReviewThread {
    /// The location's average rating, as Google gives it for the location as a whole. Null before the first read, or when Google does not say.
    #[serde(rename = "averageRating")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub average_rating: Option<InboxReviewThreadAverageRating>,
    /// The id of the location's channel.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The thread's id.
    #[serde(default)]
    pub id: String,
    /// What the thread holds: always `reviews`.
    pub kind: InboxReviewThreadKind,
    /// When Peal last read the location's reviews, in UTC (ISO 8601). Null before the first read.
    #[serde(rename = "lastCollectedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_collected_at: Option<DateTime<FixedOffset>>,
    /// When the latest review Peal keeps was written or changed, in UTC (ISO 8601). Null when it keeps none.
    #[serde(rename = "lastReviewAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub last_review_at: Option<DateTime<FixedOffset>>,
    /// How many of the location's reviews Peal keeps.
    #[serde(default)]
    pub reviews: i64,
    /// How many reviews the location has on Google, kept or not. Null before the first read, or when Google does not say.
    #[serde(rename = "totalReviewCount")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_review_count: Option<i64>,
    /// How many of the reviews Peal keeps wait for an answer.
    #[serde(default)]
    pub unanswered: i64,
}

impl InboxReviewThread {
    pub fn builder() -> InboxReviewThreadBuilder {
        <InboxReviewThreadBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxReviewThreadBuilder {
    average_rating: Option<InboxReviewThreadAverageRating>,
    channel_id: Option<String>,
    id: Option<String>,
    kind: Option<InboxReviewThreadKind>,
    last_collected_at: Option<DateTime<FixedOffset>>,
    last_review_at: Option<DateTime<FixedOffset>>,
    reviews: Option<i64>,
    total_review_count: Option<i64>,
    unanswered: Option<i64>,
}

impl InboxReviewThreadBuilder {
    pub fn average_rating(mut self, value: InboxReviewThreadAverageRating) -> Self {
        self.average_rating = Some(value);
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

    pub fn kind(mut self, value: InboxReviewThreadKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn last_collected_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_collected_at = Some(value);
        self
    }

    pub fn last_review_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_review_at = Some(value);
        self
    }

    pub fn reviews(mut self, value: i64) -> Self {
        self.reviews = Some(value);
        self
    }

    pub fn total_review_count(mut self, value: i64) -> Self {
        self.total_review_count = Some(value);
        self
    }

    pub fn unanswered(mut self, value: i64) -> Self {
        self.unanswered = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxReviewThread`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](InboxReviewThreadBuilder::channel_id)
    /// - [`id`](InboxReviewThreadBuilder::id)
    /// - [`kind`](InboxReviewThreadBuilder::kind)
    /// - [`reviews`](InboxReviewThreadBuilder::reviews)
    /// - [`unanswered`](InboxReviewThreadBuilder::unanswered)
    pub fn build(self) -> Result<InboxReviewThread, BuildError> {
        Ok(InboxReviewThread {
            average_rating: self.average_rating,
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            last_collected_at: self.last_collected_at,
            last_review_at: self.last_review_at,
            reviews: self
                .reviews
                .ok_or_else(|| BuildError::missing_field("reviews"))?,
            total_review_count: self.total_review_count,
            unanswered: self
                .unanswered
                .ok_or_else(|| BuildError::missing_field("unanswered"))?,
        })
    }
}
