pub use crate::prelude::*;

/// Peal reads feeds at public HTTPS addresses only, without a user name or a password, on the default port, at most 2048 characters long: `reason` says what this one is not. Nothing was read.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct FeedAddressRefusedEncoded {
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
    /// `notHttps`: not an HTTPS address on the default port. `credentials`: it holds a user name or a password. `malformed`: too long, or not an address. `notPublic`: its host is not on the public internet.
    pub reason: FeedAddressRefusedEncodedReason,
}

impl FeedAddressRefusedEncoded {
    pub fn builder() -> FeedAddressRefusedEncodedBuilder {
        <FeedAddressRefusedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedAddressRefusedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<FeedAddressRefusedEncodedReason>,
}

impl FeedAddressRefusedEncodedBuilder {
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

    pub fn reason(mut self, value: FeedAddressRefusedEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FeedAddressRefusedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](FeedAddressRefusedEncodedBuilder::reason)
    pub fn build(self) -> Result<FeedAddressRefusedEncoded, BuildError> {
        Ok(FeedAddressRefusedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
