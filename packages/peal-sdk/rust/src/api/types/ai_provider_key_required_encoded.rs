pub use crate::prelude::*;

/// The workspace has no key stored for this provider, its stored key can no longer be read, or the new `baseUrl` is not the address the key was typed for (any change of host or path counts): a key is never sent to another address. Send `apiKey` in the same request. Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AiProviderKeyRequiredEncoded {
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

impl AiProviderKeyRequiredEncoded {
    pub fn builder() -> AiProviderKeyRequiredEncodedBuilder {
        <AiProviderKeyRequiredEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AiProviderKeyRequiredEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl AiProviderKeyRequiredEncodedBuilder {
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

    /// Consumes the builder and constructs a [`AiProviderKeyRequiredEncoded`].
    pub fn build(self) -> Result<AiProviderKeyRequiredEncoded, BuildError> {
        Ok(AiProviderKeyRequiredEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
