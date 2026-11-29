pub use crate::prelude::*;

/// The writing assistant is off on this server: no language model is configured.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AssistantUnavailableEncoded {
    /// The kind of object, always `AssistantUnavailable`.
    #[serde(rename = "_tag")]
    pub tag: AssistantUnavailableEncodedTag,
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
}

impl AssistantUnavailableEncoded {
    pub fn builder() -> AssistantUnavailableEncodedBuilder {
        <AssistantUnavailableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AssistantUnavailableEncodedBuilder {
    tag: Option<AssistantUnavailableEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl AssistantUnavailableEncodedBuilder {
    pub fn tag(mut self, value: AssistantUnavailableEncodedTag) -> Self {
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

    /// Consumes the builder and constructs a [`AssistantUnavailableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AssistantUnavailableEncodedBuilder::tag)
    pub fn build(self) -> Result<AssistantUnavailableEncoded, BuildError> {
        Ok(AssistantUnavailableEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
