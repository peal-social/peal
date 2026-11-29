pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct NewRecyclingRule {
    /// How many posts it makes in all, the source counted: from 2 to 100. Left out, the rule ends on `until`, or after 100 posts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<i64>,
    /// How long it waits from one post to the next.
    pub every: RecyclingInterval,
    /// The id of the post to repeat: scheduled, publishing or already out.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// The id of the queue it places its posts on, at its first free slot from each due time. Left out, each post goes out at its due time.
    #[serde(rename = "queueId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_id: Option<String>,
    /// The last day it makes a post on, as YYYY-MM-DD in the source's time zone.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<CalendarDay>,
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. None when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variants: Option<Vec<RecyclingVariant>>,
}

impl NewRecyclingRule {
    pub fn builder() -> NewRecyclingRuleBuilder {
        <NewRecyclingRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewRecyclingRuleBuilder {
    count: Option<i64>,
    every: Option<RecyclingInterval>,
    post_id: Option<String>,
    queue_id: Option<String>,
    until: Option<CalendarDay>,
    variants: Option<Vec<RecyclingVariant>>,
}

impl NewRecyclingRuleBuilder {
    pub fn count(mut self, value: i64) -> Self {
        self.count = Some(value);
        self
    }

    pub fn every(mut self, value: RecyclingInterval) -> Self {
        self.every = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn queue_id(mut self, value: impl Into<String>) -> Self {
        self.queue_id = Some(value.into());
        self
    }

    pub fn until(mut self, value: CalendarDay) -> Self {
        self.until = Some(value);
        self
    }

    pub fn variants(mut self, value: Vec<RecyclingVariant>) -> Self {
        self.variants = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`NewRecyclingRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`every`](NewRecyclingRuleBuilder::every)
    /// - [`post_id`](NewRecyclingRuleBuilder::post_id)
    pub fn build(self) -> Result<NewRecyclingRule, BuildError> {
        Ok(NewRecyclingRule {
            count: self.count,
            every: self
                .every
                .ok_or_else(|| BuildError::missing_field("every"))?,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            queue_id: self.queue_id,
            until: self.until,
            variants: self.variants,
        })
    }
}
