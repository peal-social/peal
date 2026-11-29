pub use crate::prelude::*;

/// Each inbox ability's standing on one channel.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxAbilities {
    /// Whether the account can delete someone else's comment.
    pub delete: InboxAbilityStanding,
    /// Whether the account can hide a comment under its own post.
    pub hide: InboxAbilityStanding,
    /// Whether the account can like a comment.
    pub like: InboxAbilityStanding,
    /// Whether the account can send a comment's author its one private message: on Instagram and Facebook Pages, where the server reads the platform's direct messages and the workspace turned the channel's on.
    #[serde(rename = "privateReply")]
    pub private_reply: InboxAbilityStanding,
    /// Whether Peal can read the comments under the channel's posts.
    pub read: InboxAbilityStanding,
    /// Whether the account can answer a comment in public.
    pub reply: InboxAbilityStanding,
    /// Whether the account can delete from the platform a reply sent from Peal.
    pub withdraw: InboxAbilityStanding,
}

impl InboxAbilities {
    pub fn builder() -> InboxAbilitiesBuilder {
        <InboxAbilitiesBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxAbilitiesBuilder {
    delete: Option<InboxAbilityStanding>,
    hide: Option<InboxAbilityStanding>,
    like: Option<InboxAbilityStanding>,
    private_reply: Option<InboxAbilityStanding>,
    read: Option<InboxAbilityStanding>,
    reply: Option<InboxAbilityStanding>,
    withdraw: Option<InboxAbilityStanding>,
}

impl InboxAbilitiesBuilder {
    pub fn delete(mut self, value: InboxAbilityStanding) -> Self {
        self.delete = Some(value);
        self
    }

    pub fn hide(mut self, value: InboxAbilityStanding) -> Self {
        self.hide = Some(value);
        self
    }

    pub fn like(mut self, value: InboxAbilityStanding) -> Self {
        self.like = Some(value);
        self
    }

    pub fn private_reply(mut self, value: InboxAbilityStanding) -> Self {
        self.private_reply = Some(value);
        self
    }

    pub fn read(mut self, value: InboxAbilityStanding) -> Self {
        self.read = Some(value);
        self
    }

    pub fn reply(mut self, value: InboxAbilityStanding) -> Self {
        self.reply = Some(value);
        self
    }

    pub fn withdraw(mut self, value: InboxAbilityStanding) -> Self {
        self.withdraw = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxAbilities`].
    /// This method will fail if any of the following fields are not set:
    /// - [`delete`](InboxAbilitiesBuilder::delete)
    /// - [`hide`](InboxAbilitiesBuilder::hide)
    /// - [`like`](InboxAbilitiesBuilder::like)
    /// - [`private_reply`](InboxAbilitiesBuilder::private_reply)
    /// - [`read`](InboxAbilitiesBuilder::read)
    /// - [`reply`](InboxAbilitiesBuilder::reply)
    /// - [`withdraw`](InboxAbilitiesBuilder::withdraw)
    pub fn build(self) -> Result<InboxAbilities, BuildError> {
        Ok(InboxAbilities {
            delete: self
                .delete
                .ok_or_else(|| BuildError::missing_field("delete"))?,
            hide: self.hide.ok_or_else(|| BuildError::missing_field("hide"))?,
            like: self.like.ok_or_else(|| BuildError::missing_field("like"))?,
            private_reply: self
                .private_reply
                .ok_or_else(|| BuildError::missing_field("private_reply"))?,
            read: self.read.ok_or_else(|| BuildError::missing_field("read"))?,
            reply: self
                .reply
                .ok_or_else(|| BuildError::missing_field("reply"))?,
            withdraw: self
                .withdraw
                .ok_or_else(|| BuildError::missing_field("withdraw"))?,
        })
    }
}
