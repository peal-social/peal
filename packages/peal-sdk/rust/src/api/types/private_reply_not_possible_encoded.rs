pub use crate::prelude::*;

/// The comment cannot get a private reply: the channel's own account wrote it (`ownComment`), the platform no longer shows it (`gone`), or it was written longer ago than the platform's seven days allow, less Peal's hour (`tooOld`). Nothing was journalled, nor asked of the platform.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PrivateReplyNotPossibleEncoded {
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
    /// Why the comment cannot get a private reply.
    pub reason: PrivateReplyRefusal,
}

impl PrivateReplyNotPossibleEncoded {
    pub fn builder() -> PrivateReplyNotPossibleEncodedBuilder {
        <PrivateReplyNotPossibleEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PrivateReplyNotPossibleEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<PrivateReplyRefusal>,
}

impl PrivateReplyNotPossibleEncodedBuilder {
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

    pub fn reason(mut self, value: PrivateReplyRefusal) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PrivateReplyNotPossibleEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](PrivateReplyNotPossibleEncodedBuilder::reason)
    pub fn build(self) -> Result<PrivateReplyNotPossibleEncoded, BuildError> {
        Ok(PrivateReplyNotPossibleEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
