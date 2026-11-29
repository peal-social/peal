pub use crate::prelude::*;

/// A sign-in to an ad network did not come to a connection. `denied`: the person refused, or left out the permission reading needs. `expired`: the sign-in is unknown, was completed already, is older than 15 minutes or was started by someone else: start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdSignInFailedEncoded {
    /// The kind of object, always `AdSignInFailed`.
    #[serde(rename = "_tag")]
    pub tag: AdSignInFailedEncodedTag,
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
    /// Why the sign-in failed. `denied`: the person refused, or left out a permission reading needs. `expired`: the sign-in is unknown, done already, older than 15 minutes or someone else's; start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
    pub reason: AdSignInFailedEncodedReason,
}

impl AdSignInFailedEncoded {
    pub fn builder() -> AdSignInFailedEncodedBuilder {
        <AdSignInFailedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdSignInFailedEncodedBuilder {
    tag: Option<AdSignInFailedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<AdSignInFailedEncodedReason>,
}

impl AdSignInFailedEncodedBuilder {
    pub fn tag(mut self, value: AdSignInFailedEncodedTag) -> Self {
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

    pub fn reason(mut self, value: AdSignInFailedEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdSignInFailedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AdSignInFailedEncodedBuilder::tag)
    /// - [`reason`](AdSignInFailedEncodedBuilder::reason)
    pub fn build(self) -> Result<AdSignInFailedEncoded, BuildError> {
        Ok(AdSignInFailedEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
