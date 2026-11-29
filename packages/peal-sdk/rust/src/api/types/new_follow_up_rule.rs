pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct NewFollowUpRule {
    /// The id of the channel whose posts, published from now on, it acts on. Give it or `postId`, not both.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. No comment when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
    #[serde(default)]
    pub likes: i64,
    /// The id of the post it acts on, on each of its channels that can carry it. Give it or `channelId`, not both.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// Whether it reposts the post. False when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repost: Option<bool>,
}

impl NewFollowUpRule {
    pub fn builder() -> NewFollowUpRuleBuilder {
        <NewFollowUpRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewFollowUpRuleBuilder {
    channel_id: Option<String>,
    comment: Option<String>,
    likes: Option<i64>,
    post_id: Option<String>,
    repost: Option<bool>,
}

impl NewFollowUpRuleBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn comment(mut self, value: impl Into<String>) -> Self {
        self.comment = Some(value.into());
        self
    }

    pub fn likes(mut self, value: i64) -> Self {
        self.likes = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn repost(mut self, value: bool) -> Self {
        self.repost = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`NewFollowUpRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`likes`](NewFollowUpRuleBuilder::likes)
    pub fn build(self) -> Result<NewFollowUpRule, BuildError> {
        Ok(NewFollowUpRule {
            channel_id: self.channel_id,
            comment: self.comment,
            likes: self
                .likes
                .ok_or_else(|| BuildError::missing_field("likes"))?,
            post_id: self.post_id,
            repost: self.repost,
        })
    }
}
