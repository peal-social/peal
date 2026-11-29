pub use crate::prelude::*;

/// The reply says nothing, or is longer than its platform takes, counted as the platform counts. Nothing was sent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ReplyInvalidEncoded {
    /// The kind of object, always `ReplyInvalid`.
    #[serde(rename = "_tag")]
    pub tag: ReplyInvalidEncodedTag,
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
    /// How long the text that would go out is, in `unit`; null for `empty`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub length: Option<i64>,
    /// The most the platform takes, in `unit`; null for `empty`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maximum: Option<i64>,
    /// `empty`: the reply says nothing. `tooLong`: it is longer than `maximum`.
    pub reason: ReplyInvalidEncodedReason,
    /// How the platform counts length, such as characters, graphemes or bytes; null for `empty`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

impl ReplyInvalidEncoded {
    pub fn builder() -> ReplyInvalidEncodedBuilder {
        <ReplyInvalidEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ReplyInvalidEncodedBuilder {
    tag: Option<ReplyInvalidEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    length: Option<i64>,
    maximum: Option<i64>,
    reason: Option<ReplyInvalidEncodedReason>,
    unit: Option<String>,
}

impl ReplyInvalidEncodedBuilder {
    pub fn tag(mut self, value: ReplyInvalidEncodedTag) -> Self {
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

    pub fn length(mut self, value: i64) -> Self {
        self.length = Some(value);
        self
    }

    pub fn maximum(mut self, value: i64) -> Self {
        self.maximum = Some(value);
        self
    }

    pub fn reason(mut self, value: ReplyInvalidEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn unit(mut self, value: impl Into<String>) -> Self {
        self.unit = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ReplyInvalidEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ReplyInvalidEncodedBuilder::tag)
    /// - [`reason`](ReplyInvalidEncodedBuilder::reason)
    pub fn build(self) -> Result<ReplyInvalidEncoded, BuildError> {
        Ok(ReplyInvalidEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            length: self.length,
            maximum: self.maximum,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
            unit: self.unit,
        })
    }
}
