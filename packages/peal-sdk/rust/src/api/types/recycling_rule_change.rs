pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RecyclingRuleChange {
    /// How many posts it makes in all, the source counted: from 2 to 100. Null takes the count away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<i64>,
    /// True pauses the rule; false sets a paused rule going again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paused: Option<bool>,
    /// The last day it makes a post on, as YYYY-MM-DD in the source's time zone. Null takes it away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<CalendarDay>,
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. An empty array takes them away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variants: Option<Vec<RecyclingVariant>>,
}

impl RecyclingRuleChange {
    pub fn builder() -> RecyclingRuleChangeBuilder {
        <RecyclingRuleChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingRuleChangeBuilder {
    count: Option<i64>,
    paused: Option<bool>,
    until: Option<CalendarDay>,
    variants: Option<Vec<RecyclingVariant>>,
}

impl RecyclingRuleChangeBuilder {
    pub fn count(mut self, value: i64) -> Self {
        self.count = Some(value);
        self
    }

    pub fn paused(mut self, value: bool) -> Self {
        self.paused = Some(value);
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

    /// Consumes the builder and constructs a [`RecyclingRuleChange`].
    pub fn build(self) -> Result<RecyclingRuleChange, BuildError> {
        Ok(RecyclingRuleChange {
            count: self.count,
            paused: self.paused,
            until: self.until,
            variants: self.variants,
        })
    }
}
