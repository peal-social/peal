pub use crate::prelude::*;

/// The workspace makes no voice-over (`capability` `speech`) or no transcript (`transcription`): no provider and model are chosen for it (`notSet`: `PUT .../assistant/models/{capability}`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AudioUnavailableEncoded {
    /// The kind of object, always `AudioUnavailable`.
    #[serde(rename = "_tag")]
    pub tag: AudioUnavailableEncodedTag,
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
    pub capability: AudioUnavailableEncodedCapability,
    /// `notSet`: no provider and model are chosen for `capability`. `keyUnreadable`: the chosen provider's key can no longer be read; connect the provider again with its key.
    pub reason: AudioUnavailableEncodedReason,
}

impl AudioUnavailableEncoded {
    pub fn builder() -> AudioUnavailableEncodedBuilder {
        <AudioUnavailableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AudioUnavailableEncodedBuilder {
    tag: Option<AudioUnavailableEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    capability: Option<AudioUnavailableEncodedCapability>,
    reason: Option<AudioUnavailableEncodedReason>,
}

impl AudioUnavailableEncodedBuilder {
    pub fn tag(mut self, value: AudioUnavailableEncodedTag) -> Self {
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

    pub fn capability(mut self, value: AudioUnavailableEncodedCapability) -> Self {
        self.capability = Some(value);
        self
    }

    pub fn reason(mut self, value: AudioUnavailableEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AudioUnavailableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AudioUnavailableEncodedBuilder::tag)
    /// - [`capability`](AudioUnavailableEncodedBuilder::capability)
    /// - [`reason`](AudioUnavailableEncodedBuilder::reason)
    pub fn build(self) -> Result<AudioUnavailableEncoded, BuildError> {
        Ok(AudioUnavailableEncoded {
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
