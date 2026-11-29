pub use crate::prelude::*;

/// What a channel can carry of a comment rule.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ChannelCommentRule {
    /// The channel's id.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The channel's platform.
    pub platform: Platform,
    /// Whether the channel can carry the rule's private reply, whether the rule has one or not.
    #[serde(rename = "privateReply")]
    pub private_reply: CommentRulePrivateAbility,
    /// Whether the channel can carry the rule's public reply.
    pub reply: CommentRuleAbility,
}

impl ChannelCommentRule {
    pub fn builder() -> ChannelCommentRuleBuilder {
        <ChannelCommentRuleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelCommentRuleBuilder {
    channel_id: Option<String>,
    platform: Option<Platform>,
    private_reply: Option<CommentRulePrivateAbility>,
    reply: Option<CommentRuleAbility>,
}

impl ChannelCommentRuleBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn private_reply(mut self, value: CommentRulePrivateAbility) -> Self {
        self.private_reply = Some(value);
        self
    }

    pub fn reply(mut self, value: CommentRuleAbility) -> Self {
        self.reply = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ChannelCommentRule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](ChannelCommentRuleBuilder::channel_id)
    /// - [`platform`](ChannelCommentRuleBuilder::platform)
    /// - [`private_reply`](ChannelCommentRuleBuilder::private_reply)
    /// - [`reply`](ChannelCommentRuleBuilder::reply)
    pub fn build(self) -> Result<ChannelCommentRule, BuildError> {
        Ok(ChannelCommentRule {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            platform: self
                .platform
                .ok_or_else(|| BuildError::missing_field("platform"))?,
            private_reply: self
                .private_reply
                .ok_or_else(|| BuildError::missing_field("private_reply"))?,
            reply: self
                .reply
                .ok_or_else(|| BuildError::missing_field("reply"))?,
        })
    }
}
