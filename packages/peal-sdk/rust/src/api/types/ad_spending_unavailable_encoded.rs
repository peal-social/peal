pub use crate::prelude::*;

/// This server offers ads for reading only: its operator has not turned spending on. Nothing was spent or changed.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AdSpendingUnavailableEncoded {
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

impl AdSpendingUnavailableEncoded {
    pub fn builder() -> AdSpendingUnavailableEncodedBuilder {
        <AdSpendingUnavailableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdSpendingUnavailableEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl AdSpendingUnavailableEncodedBuilder {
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

    /// Consumes the builder and constructs a [`AdSpendingUnavailableEncoded`].
    pub fn build(self) -> Result<AdSpendingUnavailableEncoded, BuildError> {
        Ok(AdSpendingUnavailableEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
