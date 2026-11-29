pub use crate::prelude::*;

/// The new `url` is on another origin (scheme, host or port) than the endpoint's, and the endpoint has headers: their values are never sent to another origin. Send `headers` again in the same request, each with its `value`, or `[]` to remove them. Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WebhookHeaderValuesRequiredEncoded {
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

impl WebhookHeaderValuesRequiredEncoded {
    pub fn builder() -> WebhookHeaderValuesRequiredEncodedBuilder {
        <WebhookHeaderValuesRequiredEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookHeaderValuesRequiredEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl WebhookHeaderValuesRequiredEncodedBuilder {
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

    /// Consumes the builder and constructs a [`WebhookHeaderValuesRequiredEncoded`].
    pub fn build(self) -> Result<WebhookHeaderValuesRequiredEncoded, BuildError> {
        Ok(WebhookHeaderValuesRequiredEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
