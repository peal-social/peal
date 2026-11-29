pub use crate::prelude::*;

/// What was said in a file of the media library, as the provider wrote it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Transcript {
    /// Whether the transcript is now the file's description: it was asked for, and short enough for one.
    #[serde(rename = "descriptionSaved")]
    #[serde(default)]
    pub description_saved: bool,
    /// How long the audio lasts, in seconds, or null when the provider does not say.
    #[serde(rename = "durationSeconds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<TranscriptDurationSeconds>,
    /// The language spoken, as the provider names it, or null when it does not say.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// What is said in the file, as the provider wrote it.
    #[serde(default)]
    pub text: String,
}

impl Transcript {
    pub fn builder() -> TranscriptBuilder {
        <TranscriptBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TranscriptBuilder {
    description_saved: Option<bool>,
    duration_seconds: Option<TranscriptDurationSeconds>,
    language: Option<String>,
    text: Option<String>,
}

impl TranscriptBuilder {
    pub fn description_saved(mut self, value: bool) -> Self {
        self.description_saved = Some(value);
        self
    }

    pub fn duration_seconds(mut self, value: TranscriptDurationSeconds) -> Self {
        self.duration_seconds = Some(value);
        self
    }

    pub fn language(mut self, value: impl Into<String>) -> Self {
        self.language = Some(value.into());
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`Transcript`].
    /// This method will fail if any of the following fields are not set:
    /// - [`description_saved`](TranscriptBuilder::description_saved)
    /// - [`text`](TranscriptBuilder::text)
    pub fn build(self) -> Result<Transcript, BuildError> {
        Ok(Transcript {
            description_saved: self
                .description_saved
                .ok_or_else(|| BuildError::missing_field("description_saved"))?,
            duration_seconds: self.duration_seconds,
            language: self.language,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
