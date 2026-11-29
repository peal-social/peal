pub use crate::prelude::*;

/// An item a feed read, and what became of it. Peal does not keep what an item says.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FeedItem {
    /// The SHA-256 of the item's identity, in lowercase hex, which tells it apart from the feed's other items.
    #[serde(default)]
    pub digest: String,
    /// The date the item gave, in UTC (ISO 8601); null when it gave none.
    #[serde(rename = "itemAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub item_at: Option<DateTime<FixedOffset>>,
    /// What became of the item.
    pub outcome: FeedItemOutcome,
    /// Why its picture was not attached, for a feed that attaches pictures; null otherwise.
    #[serde(rename = "pictureSkipped")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture_skipped: Option<FeedPictureSkip>,
    /// The id of the draft or post made from it; null when none was made.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// Why it was skipped or held back; null for the other outcomes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<FeedItemReason>,
    /// When Peal first read the item, in UTC (ISO 8601).
    #[serde(rename = "seenAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub seen_at: DateTime<FixedOffset>,
}

impl FeedItem {
    pub fn builder() -> FeedItemBuilder {
        <FeedItemBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedItemBuilder {
    digest: Option<String>,
    item_at: Option<DateTime<FixedOffset>>,
    outcome: Option<FeedItemOutcome>,
    picture_skipped: Option<FeedPictureSkip>,
    post_id: Option<String>,
    reason: Option<FeedItemReason>,
    seen_at: Option<DateTime<FixedOffset>>,
}

impl FeedItemBuilder {
    pub fn digest(mut self, value: impl Into<String>) -> Self {
        self.digest = Some(value.into());
        self
    }

    pub fn item_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.item_at = Some(value);
        self
    }

    pub fn outcome(mut self, value: FeedItemOutcome) -> Self {
        self.outcome = Some(value);
        self
    }

    pub fn picture_skipped(mut self, value: FeedPictureSkip) -> Self {
        self.picture_skipped = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn reason(mut self, value: FeedItemReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn seen_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.seen_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FeedItem`].
    /// This method will fail if any of the following fields are not set:
    /// - [`digest`](FeedItemBuilder::digest)
    /// - [`outcome`](FeedItemBuilder::outcome)
    /// - [`seen_at`](FeedItemBuilder::seen_at)
    pub fn build(self) -> Result<FeedItem, BuildError> {
        Ok(FeedItem {
            digest: self
                .digest
                .ok_or_else(|| BuildError::missing_field("digest"))?,
            item_at: self.item_at,
            outcome: self
                .outcome
                .ok_or_else(|| BuildError::missing_field("outcome"))?,
            picture_skipped: self.picture_skipped,
            post_id: self.post_id,
            reason: self.reason,
            seen_at: self
                .seen_at
                .ok_or_else(|| BuildError::missing_field("seen_at"))?,
        })
    }
}
