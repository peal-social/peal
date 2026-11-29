pub use crate::prelude::*;

/// The comment has its private reply, on its way, unconfirmed or sent: its platform takes one a comment, so no other is written. One that failed lets another through.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PrivateReplyPendingEncoded {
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
    /// The id of the comment's private reply.
    #[serde(rename = "privateReplyId")]
    #[serde(default)]
    pub private_reply_id: String,
}

impl PrivateReplyPendingEncoded {
    pub fn builder() -> PrivateReplyPendingEncodedBuilder {
        <PrivateReplyPendingEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PrivateReplyPendingEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    private_reply_id: Option<String>,
}

impl PrivateReplyPendingEncodedBuilder {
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

    pub fn private_reply_id(mut self, value: impl Into<String>) -> Self {
        self.private_reply_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PrivateReplyPendingEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`private_reply_id`](PrivateReplyPendingEncodedBuilder::private_reply_id)
    pub fn build(self) -> Result<PrivateReplyPendingEncoded, BuildError> {
        Ok(PrivateReplyPendingEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            private_reply_id: self
                .private_reply_id
                .ok_or_else(|| BuildError::missing_field("private_reply_id"))?,
        })
    }
}
