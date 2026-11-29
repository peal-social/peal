pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct NewCommentRule {
    /// The id of the channel whose posts' comments the rule answers. Give exactly one of `channelId` and `postId`.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// The words the rule listens for: 1 to 10, each 60 characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.
    #[serde(default)]
    pub keywords: Vec<String>,
    /// The id of a post that went out, whose comments the rule answers on the channels the post is for. Give exactly one of `channelId` and `postId`.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// The one private message sent to the author of each comment the rule answers, after its public reply is out: on Instagram and Facebook Pages, within 7 days of the comment, on the channels whose messages are on. Plain text, 5000 characters at most, not empty. Left out, the rule answers in public only.
    #[serde(rename = "privateReply")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_reply: Option<String>,
    /// The public reply the rule sends. Plain text, 5000 characters at most, not empty, and no longer than each platform takes.
    #[serde(default)]
    pub reply: String,
}

impl NewCommentRule {
    pub fn builder() -> NewCommentRuleBuilder {
        <NewCommentRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewCommentRuleBuilder {
    channel_id: Option<String>,
    keywords: Option<Vec<String>>,
    post_id: Option<String>,
    private_reply: Option<String>,
    reply: Option<String>,
}

impl NewCommentRuleBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn keywords(mut self, value: Vec<String>) -> Self {
        self.keywords = Some(value);
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn private_reply(mut self, value: impl Into<String>) -> Self {
        self.private_reply = Some(value.into());
        self
    }

    pub fn reply(mut self, value: impl Into<String>) -> Self {
        self.reply = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`NewCommentRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`keywords`](NewCommentRuleBuilder::keywords)
    /// - [`reply`](NewCommentRuleBuilder::reply)
    pub fn build(self) -> Result<NewCommentRule, BuildError> {
        Ok(NewCommentRule {
            channel_id: self.channel_id,
            keywords: self
                .keywords
                .ok_or_else(|| BuildError::missing_field("keywords"))?,
            post_id: self.post_id,
            private_reply: self.private_reply,
            reply: self
                .reply
                .ok_or_else(|| BuildError::missing_field("reply"))?,
        })
    }
}
