pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct FollowUpRuleChange {
    /// The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. Null takes the comment away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<i64>,
    /// True pauses the rule; false sets a paused rule going again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paused: Option<bool>,
    /// Whether it reposts the post.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repost: Option<bool>,
}

impl FollowUpRuleChange {
    pub fn builder() -> FollowUpRuleChangeBuilder {
        <FollowUpRuleChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FollowUpRuleChangeBuilder {
    comment: Option<String>,
    likes: Option<i64>,
    paused: Option<bool>,
    repost: Option<bool>,
}

impl FollowUpRuleChangeBuilder {
    pub fn comment(mut self, value: impl Into<String>) -> Self {
        self.comment = Some(value.into());
        self
    }

    pub fn likes(mut self, value: i64) -> Self {
        self.likes = Some(value);
        self
    }

    pub fn paused(mut self, value: bool) -> Self {
        self.paused = Some(value);
        self
    }

    pub fn repost(mut self, value: bool) -> Self {
        self.repost = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FollowUpRuleChange`].
    pub fn build(self) -> Result<FollowUpRuleChange, BuildError> {
        Ok(FollowUpRuleChange {
            comment: self.comment,
            likes: self.likes,
            paused: self.paused,
            repost: self.repost,
        })
    }
}
