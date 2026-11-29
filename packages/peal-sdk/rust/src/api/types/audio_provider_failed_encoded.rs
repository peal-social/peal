pub use crate::prelude::*;

/// The provider the workspace chose for voice-overs (`capability` `speech`) or transcripts (`transcription`) gave none, for `reason`. The request still counts toward the day's allowance, as the provider may have billed it. Nothing was kept.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AudioProviderFailedEncoded {
    /// The kind of object, always `AudioProviderFailed`.
    #[serde(rename = "_tag")]
    pub tag: AudioProviderFailedEncodedTag,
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
    /// `speech` for voice-overs, `transcription` for transcripts.
    pub capability: AudioProviderFailedEncodedCapability,
    /// Why the provider gave nothing.
    pub reason: AudioFailureReason,
}

impl AudioProviderFailedEncoded {
    pub fn builder() -> AudioProviderFailedEncodedBuilder {
        <AudioProviderFailedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AudioProviderFailedEncodedBuilder {
    tag: Option<AudioProviderFailedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    capability: Option<AudioProviderFailedEncodedCapability>,
    reason: Option<AudioFailureReason>,
}

impl AudioProviderFailedEncodedBuilder {
    pub fn tag(mut self, value: AudioProviderFailedEncodedTag) -> Self {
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

    pub fn capability(mut self, value: AudioProviderFailedEncodedCapability) -> Self {
        self.capability = Some(value);
        self
    }

    pub fn reason(mut self, value: AudioFailureReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AudioProviderFailedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AudioProviderFailedEncodedBuilder::tag)
    /// - [`capability`](AudioProviderFailedEncodedBuilder::capability)
    /// - [`reason`](AudioProviderFailedEncodedBuilder::reason)
    pub fn build(self) -> Result<AudioProviderFailedEncoded, BuildError> {
        Ok(AudioProviderFailedEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            capability: self
                .capability
                .ok_or_else(|| BuildError::missing_field("capability"))?,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
