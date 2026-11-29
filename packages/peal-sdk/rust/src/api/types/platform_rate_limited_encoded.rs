pub use crate::prelude::*;

/// The platform asked to slow down, or an allowance of the day is spent. `retryAfterSeconds` is how long it asked to wait, when it said.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PlatformRateLimitedEncoded {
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
    /// How many seconds the platform asked to wait before trying again; null when it did not say.
    #[serde(rename = "retryAfterSeconds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<i64>,
}

impl PlatformRateLimitedEncoded {
    pub fn builder() -> PlatformRateLimitedEncodedBuilder {
        <PlatformRateLimitedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PlatformRateLimitedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    retry_after_seconds: Option<i64>,
}

impl PlatformRateLimitedEncodedBuilder {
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

    pub fn retry_after_seconds(mut self, value: i64) -> Self {
        self.retry_after_seconds = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PlatformRateLimitedEncoded`].
    pub fn build(self) -> Result<PlatformRateLimitedEncoded, BuildError> {
        Ok(PlatformRateLimitedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            retry_after_seconds: self.retry_after_seconds,
        })
    }
}
