pub use crate::prelude::*;

/// Peal read the address and could not take what it gave as a feed: `reason` says why. Nothing was kept.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FeedUnreadableEncoded {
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
    /// `unreachable`: the address gave no answer Peal could use. `notAFeed`: it gave something other than RSS 2.0, Atom 1.0 or JSON Feed 1.1. `tooLarge`: its body is larger than Peal reads.
    pub reason: FeedUnreadableEncodedReason,
}

impl FeedUnreadableEncoded {
    pub fn builder() -> FeedUnreadableEncodedBuilder {
        <FeedUnreadableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedUnreadableEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<FeedUnreadableEncodedReason>,
}

impl FeedUnreadableEncodedBuilder {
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

    pub fn reason(mut self, value: FeedUnreadableEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FeedUnreadableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](FeedUnreadableEncodedBuilder::reason)
    pub fn build(self) -> Result<FeedUnreadableEncoded, BuildError> {
        Ok(FeedUnreadableEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
