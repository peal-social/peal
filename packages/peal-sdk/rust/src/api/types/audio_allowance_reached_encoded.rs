pub use crate::prelude::*;

/// The workspace asked for `dailyLimit` voice-overs (`capability` `speech`) or transcripts (`transcription`) today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing was asked.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AudioAllowanceReachedEncoded {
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
    pub capability: AudioAllowanceReachedEncodedCapability,
    /// How many voice-overs or transcripts a workspace may ask for each day.
    #[serde(rename = "dailyLimit")]
    #[serde(default)]
    pub daily_limit: i64,
    /// When the day's count starts again, at midnight UTC (ISO 8601).
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
}

impl AudioAllowanceReachedEncoded {
    pub fn builder() -> AudioAllowanceReachedEncodedBuilder {
        <AudioAllowanceReachedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AudioAllowanceReachedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    capability: Option<AudioAllowanceReachedEncodedCapability>,
    daily_limit: Option<i64>,
    resets_at: Option<DateTime<FixedOffset>>,
}

impl AudioAllowanceReachedEncodedBuilder {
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

    pub fn capability(mut self, value: AudioAllowanceReachedEncodedCapability) -> Self {
        self.capability = Some(value);
        self
    }

    pub fn daily_limit(mut self, value: i64) -> Self {
        self.daily_limit = Some(value);
        self
    }

    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AudioAllowanceReachedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`capability`](AudioAllowanceReachedEncodedBuilder::capability)
    /// - [`daily_limit`](AudioAllowanceReachedEncodedBuilder::daily_limit)
    /// - [`resets_at`](AudioAllowanceReachedEncodedBuilder::resets_at)
    pub fn build(self) -> Result<AudioAllowanceReachedEncoded, BuildError> {
        Ok(AudioAllowanceReachedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            capability: self
                .capability
                .ok_or_else(|| BuildError::missing_field("capability"))?,
            daily_limit: self
                .daily_limit
                .ok_or_else(|| BuildError::missing_field("daily_limit"))?,
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
        })
    }
}
