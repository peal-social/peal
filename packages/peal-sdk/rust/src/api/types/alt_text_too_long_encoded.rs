pub use crate::prelude::*;

/// The media's description (its alt text) is longer than Peal keeps: `maxLength` says how long it may be. Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AltTextTooLongEncoded {
    /// The kind of object, always `AltTextTooLong`.
    #[serde(rename = "_tag")]
    pub tag: AltTextTooLongEncodedTag,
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
    /// The longest description Peal keeps, in UTF-16 code units, once spaces at either end are trimmed.
    #[serde(rename = "maxLength")]
    #[serde(default)]
    pub max_length: i64,
}

impl AltTextTooLongEncoded {
    pub fn builder() -> AltTextTooLongEncodedBuilder {
        <AltTextTooLongEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AltTextTooLongEncodedBuilder {
    tag: Option<AltTextTooLongEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    max_length: Option<i64>,
}

impl AltTextTooLongEncodedBuilder {
    pub fn tag(mut self, value: AltTextTooLongEncodedTag) -> Self {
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

    pub fn max_length(mut self, value: i64) -> Self {
        self.max_length = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AltTextTooLongEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AltTextTooLongEncodedBuilder::tag)
    /// - [`max_length`](AltTextTooLongEncodedBuilder::max_length)
    pub fn build(self) -> Result<AltTextTooLongEncoded, BuildError> {
        Ok(AltTextTooLongEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            max_length: self
                .max_length
                .ok_or_else(|| BuildError::missing_field("max_length"))?,
        })
    }
}
