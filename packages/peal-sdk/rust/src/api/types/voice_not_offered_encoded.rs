pub use crate::prelude::*;

/// A `voice` was named, but the provider chosen for voice-overs takes none (`voices` null in its `speech` offer of `peal-contract/ai-providers`): leave it out. Nothing was asked or counted.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct VoiceNotOfferedEncoded {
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

impl VoiceNotOfferedEncoded {
    pub fn builder() -> VoiceNotOfferedEncodedBuilder {
        <VoiceNotOfferedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct VoiceNotOfferedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl VoiceNotOfferedEncodedBuilder {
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

    /// Consumes the builder and constructs a [`VoiceNotOfferedEncoded`].
    pub fn build(self) -> Result<VoiceNotOfferedEncoded, BuildError> {
        Ok(VoiceNotOfferedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
