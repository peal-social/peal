pub use crate::prelude::*;

/// The rule cannot answer, for `reason`: its keywords are none, more than 10 or longer than 60 characters (`keywords`), its reply is empty (`emptyReply`), it answers on no channel of the inbox (`noChannel`: a post's rule needs a post that went out), or (`channels`) no channel can carry its reply, or it is too long for one that could: `channels` says, for each channel, why not; its private reply is empty (`emptyPrivateReply`), or (`privateReply`) no channel that answers can carry it, or it is too long for one that could: each channel's `privateReply` says why not. Nothing was started or changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CommentRuleNotPossibleEncoded {
    /// The kind of object, always `CommentRuleNotPossible`.
    #[serde(rename = "_tag")]
    pub tag: CommentRuleNotPossibleEncodedTag,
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
    /// For each channel of the rule, whether it can carry the reply and the private reply, and why not.
    #[serde(default)]
    pub channels: Vec<ChannelCommentRule>,
    /// Why the rule cannot answer.
    pub reason: CommentRuleRefusal,
}

impl CommentRuleNotPossibleEncoded {
    pub fn builder() -> CommentRuleNotPossibleEncodedBuilder {
        <CommentRuleNotPossibleEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CommentRuleNotPossibleEncodedBuilder {
    tag: Option<CommentRuleNotPossibleEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    channels: Option<Vec<ChannelCommentRule>>,
    reason: Option<CommentRuleRefusal>,
}

impl CommentRuleNotPossibleEncodedBuilder {
    pub fn tag(mut self, value: CommentRuleNotPossibleEncodedTag) -> Self {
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

    pub fn channels(mut self, value: Vec<ChannelCommentRule>) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn reason(mut self, value: CommentRuleRefusal) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CommentRuleNotPossibleEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](CommentRuleNotPossibleEncodedBuilder::tag)
    /// - [`channels`](CommentRuleNotPossibleEncodedBuilder::channels)
    /// - [`reason`](CommentRuleNotPossibleEncodedBuilder::reason)
    pub fn build(self) -> Result<CommentRuleNotPossibleEncoded, BuildError> {
        Ok(CommentRuleNotPossibleEncoded {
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
