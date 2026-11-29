pub use crate::prelude::*;

/// The return address was refused: it is not an HTTPS address (or HTTP on this machine), or its origin is not one the workspace's partner account registered. A workspace without a partner account takes no return address. Nothing was created.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ReturnUrlNotAllowedEncoded {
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

impl ReturnUrlNotAllowedEncoded {
    pub fn builder() -> ReturnUrlNotAllowedEncodedBuilder {
        <ReturnUrlNotAllowedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ReturnUrlNotAllowedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl ReturnUrlNotAllowedEncodedBuilder {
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

    /// Consumes the builder and constructs a [`ReturnUrlNotAllowedEncoded`].
    pub fn build(self) -> Result<ReturnUrlNotAllowedEncoded, BuildError> {
        Ok(ReturnUrlNotAllowedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
