pub use crate::prelude::*;

/// The workspace's members had Peal read 30 addresses within the hour, the most it may (adding a feed, changing its address, resuming one and previewing one each read it): nothing was read. Try again in `retryAfterSeconds` seconds.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct FeedReadsLimitedEncoded {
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
    /// How many seconds until the hour ends, as the `Retry-After` header says.
    #[serde(rename = "retryAfterSeconds")]
    #[serde(default)]
    pub retry_after_seconds: i64,
}

impl FeedReadsLimitedEncoded {
    pub fn builder() -> FeedReadsLimitedEncodedBuilder {
        <FeedReadsLimitedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedReadsLimitedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    retry_after_seconds: Option<i64>,
}

impl FeedReadsLimitedEncodedBuilder {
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

    /// Consumes the builder and constructs a [`FeedReadsLimitedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`retry_after_seconds`](FeedReadsLimitedEncodedBuilder::retry_after_seconds)
    pub fn build(self) -> Result<FeedReadsLimitedEncoded, BuildError> {
        Ok(FeedReadsLimitedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            retry_after_seconds: self
                .retry_after_seconds
                .ok_or_else(|| BuildError::missing_field("retry_after_seconds"))?,
        })
    }
}
