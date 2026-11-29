pub use crate::prelude::*;

/// The comment rule ended (`reason`) and changes no more: start another one. Nothing was changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CommentRuleEndedEncoded {
    /// The kind of object, always `CommentRuleEnded`.
    #[serde(rename = "_tag")]
    pub tag: CommentRuleEndedEncodedTag,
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
    /// Why the comment rule ended.
    pub reason: CommentRuleEndReason,
}

impl CommentRuleEndedEncoded {
    pub fn builder() -> CommentRuleEndedEncodedBuilder {
        <CommentRuleEndedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CommentRuleEndedEncodedBuilder {
    tag: Option<CommentRuleEndedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<CommentRuleEndReason>,
}

impl CommentRuleEndedEncodedBuilder {
    pub fn tag(mut self, value: CommentRuleEndedEncodedTag) -> Self {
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

    pub fn reason(mut self, value: CommentRuleEndReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CommentRuleEndedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](CommentRuleEndedEncodedBuilder::tag)
    /// - [`reason`](CommentRuleEndedEncodedBuilder::reason)
    pub fn build(self) -> Result<CommentRuleEndedEncoded, BuildError> {
        Ok(CommentRuleEndedEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
