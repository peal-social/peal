pub use crate::prelude::*;

/// The stored file does not have the declared size or type. It was deleted, and the media is rejected.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct UploadRejectedEncoded {
    /// The kind of object, always `UploadRejected`.
    #[serde(rename = "_tag")]
    pub tag: UploadRejectedEncodedTag,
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
    /// How the stored file differs from the one declared.
    pub reason: RejectionReason,
}

impl UploadRejectedEncoded {
    pub fn builder() -> UploadRejectedEncodedBuilder {
        <UploadRejectedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct UploadRejectedEncodedBuilder {
    tag: Option<UploadRejectedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<RejectionReason>,
}

impl UploadRejectedEncodedBuilder {
    pub fn tag(mut self, value: UploadRejectedEncodedTag) -> Self {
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

    pub fn reason(mut self, value: RejectionReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`UploadRejectedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](UploadRejectedEncodedBuilder::tag)
    /// - [`reason`](UploadRejectedEncodedBuilder::reason)
    pub fn build(self) -> Result<UploadRejectedEncoded, BuildError> {
        Ok(UploadRejectedEncoded {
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
