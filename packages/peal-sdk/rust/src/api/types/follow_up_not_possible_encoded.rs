pub use crate::prelude::*;

/// The rule cannot act, for `reason`: it asks for neither a comment nor a repost (`noAction`), its comment is empty (`emptyComment`), its post was cancelled (`postCancelled`) or goes to no channel (`noChannel`), another rule already follows up all it asks on the post (`alreadyFollowedUp`: stop that one first), nothing of the post is left to publish and no channel it went out on can still be followed up: its seven days passed, it failed, or no channel there carries the rule (`windowPassed`), or (`channels`) no channel can carry what it asks, or its comment is longer than a channel that could carry it takes: `channels` says, for each channel and kind, why not. Nothing was started or changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FollowUpNotPossibleEncoded {
    /// The kind of object, always `FollowUpNotPossible`.
    #[serde(rename = "_tag")]
    pub tag: FollowUpNotPossibleEncodedTag,
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// For each channel of the post, whether it can carry each kind of follow-up the rule asks, and why not.
    #[serde(default)]
    pub channels: Vec<ChannelFollowUps>,
    /// Why the rule cannot act.
    pub reason: FollowUpRefusal,
}

impl FollowUpNotPossibleEncoded {
    pub fn builder() -> FollowUpNotPossibleEncodedBuilder {
        <FollowUpNotPossibleEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FollowUpNotPossibleEncodedBuilder {
    tag: Option<FollowUpNotPossibleEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    channels: Option<Vec<ChannelFollowUps>>,
    reason: Option<FollowUpRefusal>,
}

impl FollowUpNotPossibleEncodedBuilder {
    pub fn tag(mut self, value: FollowUpNotPossibleEncodedTag) -> Self {
        self.tag = Some(value);
        self
    }

    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn message(mut self, value: impl Into<String>) -> Self {
        self.message = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn channels(mut self, value: Vec<ChannelFollowUps>) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn reason(mut self, value: FollowUpRefusal) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FollowUpNotPossibleEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](FollowUpNotPossibleEncodedBuilder::tag)
    /// - [`channels`](FollowUpNotPossibleEncodedBuilder::channels)
    /// - [`reason`](FollowUpNotPossibleEncodedBuilder::reason)
    pub fn build(self) -> Result<FollowUpNotPossibleEncoded, BuildError> {
        Ok(FollowUpNotPossibleEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            channels: self
                .channels
                .ok_or_else(|| BuildError::missing_field("channels"))?,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
