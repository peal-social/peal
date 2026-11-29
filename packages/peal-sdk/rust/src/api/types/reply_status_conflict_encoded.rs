pub use crate::prelude::*;

/// The reply is not in a state that allows this: only an unconfirmed reply is confirmed, and only a sent one, which Peal knows the address of, is taken back.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ReplyStatusConflictEncoded {
    /// The kind of object, always `ReplyStatusConflict`.
    #[serde(rename = "_tag")]
    pub tag: ReplyStatusConflictEncodedTag,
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
    /// The reply's status: `sending`, `sent`, `failed`, `unconfirmed` or `withdrawn`.
    #[serde(default)]
    pub status: String,
}

impl ReplyStatusConflictEncoded {
    pub fn builder() -> ReplyStatusConflictEncodedBuilder {
        <ReplyStatusConflictEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ReplyStatusConflictEncodedBuilder {
    tag: Option<ReplyStatusConflictEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    status: Option<String>,
}

impl ReplyStatusConflictEncodedBuilder {
    pub fn tag(mut self, value: ReplyStatusConflictEncodedTag) -> Self {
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

    pub fn status(mut self, value: impl Into<String>) -> Self {
        self.status = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ReplyStatusConflictEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ReplyStatusConflictEncodedBuilder::tag)
    /// - [`status`](ReplyStatusConflictEncodedBuilder::status)
    pub fn build(self) -> Result<ReplyStatusConflictEncoded, BuildError> {
        Ok(ReplyStatusConflictEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
        })
    }
}
