pub use crate::prelude::*;

/// The ad account cannot take a boost now. `status`: its network does not let it run ads (disabled, unpaid, in review, closed). `reconnectNeeded`: the network refused its sign-in, whose person signs in again. `permission`: its sign-in did not allow making and running ads.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdAccountUnusableEncoded {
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
    /// Why the account cannot take a boost. `status`: its network does not let it run ads. `reconnectNeeded`: the person who connected it signs in again. `permission`: its sign-in did not allow making and running ads.
    pub reason: AdAccountUnusableEncodedReason,
}

impl AdAccountUnusableEncoded {
    pub fn builder() -> AdAccountUnusableEncodedBuilder {
        <AdAccountUnusableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAccountUnusableEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<AdAccountUnusableEncodedReason>,
}

impl AdAccountUnusableEncodedBuilder {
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

    pub fn reason(mut self, value: AdAccountUnusableEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdAccountUnusableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](AdAccountUnusableEncodedBuilder::reason)
    pub fn build(self) -> Result<AdAccountUnusableEncoded, BuildError> {
        Ok(AdAccountUnusableEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
