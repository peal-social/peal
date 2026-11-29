pub use crate::prelude::*;

/// The template cannot write posts: it names a placeholder other than `{title}`, `{link}` and `{summary}`, is longer than 1000 characters, would write a post longer than 65,536 characters with each placeholder filled to the most an item gives (a title 300, a link 2048, a summary 280), or is empty. Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FeedTemplateInvalidEncoded {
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
    /// The placeholder the template names that Peal does not know; present only for `unknownPlaceholder`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    /// `empty`: the template says nothing. `tooLong`: it is longer than allowed, or could write a post longer than one holds. `unknownPlaceholder`: it names a placeholder other than `{title}`, `{link}` and `{summary}`.
    pub reason: FeedTemplateInvalidEncodedReason,
}

impl FeedTemplateInvalidEncoded {
    pub fn builder() -> FeedTemplateInvalidEncodedBuilder {
        <FeedTemplateInvalidEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedTemplateInvalidEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    placeholder: Option<String>,
    reason: Option<FeedTemplateInvalidEncodedReason>,
}

impl FeedTemplateInvalidEncodedBuilder {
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

    pub fn placeholder(mut self, value: impl Into<String>) -> Self {
        self.placeholder = Some(value.into());
        self
    }

    pub fn reason(mut self, value: FeedTemplateInvalidEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FeedTemplateInvalidEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](FeedTemplateInvalidEncodedBuilder::reason)
    pub fn build(self) -> Result<FeedTemplateInvalidEncoded, BuildError> {
        Ok(FeedTemplateInvalidEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            placeholder: self.placeholder,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
