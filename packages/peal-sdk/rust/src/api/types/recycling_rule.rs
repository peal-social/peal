pub use crate::prelude::*;

/// A rule that makes a post repeat: a new post from a source post at an interval, until a count or a day, with text variants taken in turn.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct RecyclingRule {
    /// The source's time, in UTC (ISO 8601). Every due time counts from it, so moving the source does not move them.
    #[serde(rename = "anchorAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub anchor_at: DateTime<FixedOffset>,
    /// The next 3 posts it will make at most, with the variant each says; empty once it ended.
    #[serde(default)]
    pub coming: Vec<RecyclingComing>,
    /// How many posts it makes in all, the source counted; null for no count. A rule makes 100 at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<i64>,
    /// When the rule was started, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// Why it ended; null unless it did.
    #[serde(rename = "endedReason")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_reason: Option<RecyclingEndReason>,
    /// How long it waits from one post to the next.
    pub every: RecyclingInterval,
    /// The rule's id.
    #[serde(default)]
    pub id: String,
    /// The time its latest post had, in UTC (ISO 8601). The next post is made once it has passed.
    #[serde(rename = "lastDueAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub last_due_at: DateTime<FixedOffset>,
    /// How many posts it has made, the source counted.
    #[serde(default)]
    pub made: i64,
    /// When its next post goes out, or from when it takes the queue's first free slot, in UTC (ISO 8601); null once it ended.
    #[serde(rename = "nextDueAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub next_due_at: Option<DateTime<FixedOffset>>,
    /// The id of the queue it places its posts on; null when each goes out at its due time.
    #[serde(rename = "queueId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_id: Option<String>,
    /// The id of the post it repeats.
    #[serde(rename = "sourcePostId")]
    #[serde(default)]
    pub source_post_id: String,
    /// The id of the member who started it; null for an API key, or once they left Peal.
    #[serde(rename = "startedBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_by: Option<String>,
    /// How it was started: in the web app, with an API key or through an application. Its posts act as that, as it is when each is made.
    #[serde(rename = "startedVia")]
    pub started_via: PostOrigin,
    /// Whether the rule makes posts, or why not.
    pub status: RecyclingStatus,
    /// The IANA time zone its wall-clock times are read in: the source's.
    #[serde(rename = "timeZone")]
    #[serde(default)]
    pub time_zone: String,
    /// The last day it makes a post on, in its time zone; null for none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<CalendarDay>,
    /// The texts its posts take turns with: the source's text, then each variant in turn, then the source's again. Empty for none.
    #[serde(default)]
    pub variants: Vec<RecyclingRuleVariantsItem>,
}

impl RecyclingRule {
    pub fn builder() -> RecyclingRuleBuilder {
        <RecyclingRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingRuleBuilder {
    anchor_at: Option<DateTime<FixedOffset>>,
    coming: Option<Vec<RecyclingComing>>,
    count: Option<i64>,
    created_at: Option<DateTime<FixedOffset>>,
    ended_reason: Option<RecyclingEndReason>,
    every: Option<RecyclingInterval>,
    id: Option<String>,
    last_due_at: Option<DateTime<FixedOffset>>,
    made: Option<i64>,
    next_due_at: Option<DateTime<FixedOffset>>,
    queue_id: Option<String>,
    source_post_id: Option<String>,
    started_by: Option<String>,
    started_via: Option<PostOrigin>,
    status: Option<RecyclingStatus>,
    time_zone: Option<String>,
    until: Option<CalendarDay>,
    variants: Option<Vec<RecyclingRuleVariantsItem>>,
}

impl RecyclingRuleBuilder {
    pub fn anchor_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.anchor_at = Some(value);
        self
    }

    pub fn coming(mut self, value: Vec<RecyclingComing>) -> Self {
        self.coming = Some(value);
        self
    }

    pub fn count(mut self, value: i64) -> Self {
        self.count = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn ended_reason(mut self, value: RecyclingEndReason) -> Self {
        self.ended_reason = Some(value);
        self
    }

    pub fn every(mut self, value: RecyclingInterval) -> Self {
        self.every = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn last_due_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.last_due_at = Some(value);
        self
    }

    pub fn made(mut self, value: i64) -> Self {
        self.made = Some(value);
        self
    }

    pub fn next_due_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.next_due_at = Some(value);
        self
    }

    pub fn queue_id(mut self, value: impl Into<String>) -> Self {
        self.queue_id = Some(value.into());
        self
    }

    pub fn source_post_id(mut self, value: impl Into<String>) -> Self {
        self.source_post_id = Some(value.into());
        self
    }

    pub fn started_by(mut self, value: impl Into<String>) -> Self {
        self.started_by = Some(value.into());
        self
    }

    pub fn started_via(mut self, value: PostOrigin) -> Self {
        self.started_via = Some(value);
        self
    }

    pub fn status(mut self, value: RecyclingStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn time_zone(mut self, value: impl Into<String>) -> Self {
        self.time_zone = Some(value.into());
        self
    }

    pub fn until(mut self, value: CalendarDay) -> Self {
        self.until = Some(value);
        self
    }

    pub fn variants(mut self, value: Vec<RecyclingRuleVariantsItem>) -> Self {
        self.variants = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RecyclingRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`anchor_at`](RecyclingRuleBuilder::anchor_at)
    /// - [`coming`](RecyclingRuleBuilder::coming)
    /// - [`created_at`](RecyclingRuleBuilder::created_at)
    /// - [`every`](RecyclingRuleBuilder::every)
    /// - [`id`](RecyclingRuleBuilder::id)
    /// - [`last_due_at`](RecyclingRuleBuilder::last_due_at)
    /// - [`made`](RecyclingRuleBuilder::made)
    /// - [`source_post_id`](RecyclingRuleBuilder::source_post_id)
    /// - [`started_via`](RecyclingRuleBuilder::started_via)
    /// - [`status`](RecyclingRuleBuilder::status)
    /// - [`time_zone`](RecyclingRuleBuilder::time_zone)
    /// - [`variants`](RecyclingRuleBuilder::variants)
    pub fn build(self) -> Result<RecyclingRule, BuildError> {
        Ok(RecyclingRule {
            anchor_at: self
                .anchor_at
                .ok_or_else(|| BuildError::missing_field("anchor_at"))?,
            coming: self
                .coming
                .ok_or_else(|| BuildError::missing_field("coming"))?,
            count: self.count,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            ended_reason: self.ended_reason,
            every: self
                .every
                .ok_or_else(|| BuildError::missing_field("every"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            last_due_at: self
                .last_due_at
                .ok_or_else(|| BuildError::missing_field("last_due_at"))?,
            made: self.made.ok_or_else(|| BuildError::missing_field("made"))?,
            next_due_at: self.next_due_at,
            queue_id: self.queue_id,
            source_post_id: self
                .source_post_id
                .ok_or_else(|| BuildError::missing_field("source_post_id"))?,
            started_by: self.started_by,
            started_via: self
                .started_via
                .ok_or_else(|| BuildError::missing_field("started_via"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            time_zone: self
                .time_zone
                .ok_or_else(|| BuildError::missing_field("time_zone"))?,
            until: self.until,
            variants: self
                .variants
                .ok_or_else(|| BuildError::missing_field("variants"))?,
        })
    }
}
