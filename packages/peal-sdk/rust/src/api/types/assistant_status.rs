pub use crate::prelude::*;

/// What the writing assistant does for the workspace, who does it, and how many requests are left.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AssistantStatus {
    /// Whether the assistant writes for the workspace: it brought its own text provider, or the server has a language model. Clients hide the assistant otherwise.
    #[serde(default)]
    pub available: bool,
    /// How many requests of the server's model the workspace may send each UTC day. It bounds nothing while `source` is `workspace`. With `month`, the month's most.
    #[serde(rename = "dailyLimit")]
    #[serde(default)]
    pub daily_limit: i64,
    /// Whether the assistant makes images, and on what terms.
    #[serde(default)]
    pub images: AssistantImagesStatus,
    /// The longest text the assistant takes, in UTF-16 code units.
    #[serde(rename = "maxTextLength")]
    #[serde(default)]
    pub max_text_length: i64,
    /// On a server that bills, the month of the server's requests; `dailyLimit`, `remaining` and `resetsAt` then tell the month. Null elsewhere, and while `source` is `workspace`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub month: Option<AssistantMonth>,
    /// Why the assistant is off when the server could write, or null.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<AssistantOffReason>,
    /// How many requests of the server's model are left today, or this month with `month`.
    #[serde(default)]
    pub remaining: i64,
    /// When the count starts again, in UTC (ISO 8601): midnight UTC, or the first of next month with `month`.
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
    /// Whether the workspace composes slide videos, and how many are left today.
    #[serde(default)]
    pub slideshows: AssistantSlideshowsStatus,
    /// Who writes the workspace's text, or null when nobody does (`available` false).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<AssistantTextSource>,
    /// Whether the workspace transcribes its audio and videos, and how many are left today.
    #[serde(default)]
    pub transcriptions: AssistantTranscriptionsStatus,
    /// Whether the workspace makes videos, and how many are left today.
    #[serde(default)]
    pub videos: AssistantVideosStatus,
    /// Whether the workspace makes voice-overs, and how many are left today.
    #[serde(default)]
    pub voiceovers: AssistantVoiceoversStatus,
}

impl AssistantStatus {
    pub fn builder() -> AssistantStatusBuilder {
        <AssistantStatusBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AssistantStatusBuilder {
    available: Option<bool>,
    daily_limit: Option<i64>,
    images: Option<AssistantImagesStatus>,
    max_text_length: Option<i64>,
    month: Option<AssistantMonth>,
    reason: Option<AssistantOffReason>,
    remaining: Option<i64>,
    resets_at: Option<DateTime<FixedOffset>>,
    slideshows: Option<AssistantSlideshowsStatus>,
    source: Option<AssistantTextSource>,
    transcriptions: Option<AssistantTranscriptionsStatus>,
    videos: Option<AssistantVideosStatus>,
    voiceovers: Option<AssistantVoiceoversStatus>,
}

impl AssistantStatusBuilder {
    pub fn available(mut self, value: bool) -> Self {
        self.available = Some(value);
        self
    }

    pub fn daily_limit(mut self, value: i64) -> Self {
        self.daily_limit = Some(value);
        self
    }

    pub fn images(mut self, value: AssistantImagesStatus) -> Self {
        self.images = Some(value);
        self
    }

    pub fn max_text_length(mut self, value: i64) -> Self {
        self.max_text_length = Some(value);
        self
    }

    pub fn month(mut self, value: AssistantMonth) -> Self {
        self.month = Some(value);
        self
    }

    pub fn reason(mut self, value: AssistantOffReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn remaining(mut self, value: i64) -> Self {
        self.remaining = Some(value);
        self
    }

    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    pub fn slideshows(mut self, value: AssistantSlideshowsStatus) -> Self {
        self.slideshows = Some(value);
        self
    }

    pub fn source(mut self, value: AssistantTextSource) -> Self {
        self.source = Some(value);
        self
    }

    pub fn transcriptions(mut self, value: AssistantTranscriptionsStatus) -> Self {
        self.transcriptions = Some(value);
        self
    }

    pub fn videos(mut self, value: AssistantVideosStatus) -> Self {
        self.videos = Some(value);
        self
    }

    pub fn voiceovers(mut self, value: AssistantVoiceoversStatus) -> Self {
        self.voiceovers = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AssistantStatus`].
    /// This method will fail if any of the following fields are not set:
    /// - [`available`](AssistantStatusBuilder::available)
    /// - [`daily_limit`](AssistantStatusBuilder::daily_limit)
    /// - [`images`](AssistantStatusBuilder::images)
    /// - [`max_text_length`](AssistantStatusBuilder::max_text_length)
    /// - [`remaining`](AssistantStatusBuilder::remaining)
    /// - [`resets_at`](AssistantStatusBuilder::resets_at)
    /// - [`slideshows`](AssistantStatusBuilder::slideshows)
    /// - [`transcriptions`](AssistantStatusBuilder::transcriptions)
    /// - [`videos`](AssistantStatusBuilder::videos)
    /// - [`voiceovers`](AssistantStatusBuilder::voiceovers)
    pub fn build(self) -> Result<AssistantStatus, BuildError> {
        Ok(AssistantStatus {
            available: self
                .available
                .ok_or_else(|| BuildError::missing_field("available"))?,
            daily_limit: self
                .daily_limit
                .ok_or_else(|| BuildError::missing_field("daily_limit"))?,
            images: self
                .images
                .ok_or_else(|| BuildError::missing_field("images"))?,
            max_text_length: self
                .max_text_length
                .ok_or_else(|| BuildError::missing_field("max_text_length"))?,
            month: self.month,
            reason: self.reason,
            remaining: self
                .remaining
                .ok_or_else(|| BuildError::missing_field("remaining"))?,
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
            slideshows: self
                .slideshows
                .ok_or_else(|| BuildError::missing_field("slideshows"))?,
            source: self.source,
            transcriptions: self
                .transcriptions
                .ok_or_else(|| BuildError::missing_field("transcriptions"))?,
            videos: self
                .videos
                .ok_or_else(|| BuildError::missing_field("videos"))?,
            voiceovers: self
                .voiceovers
                .ok_or_else(|| BuildError::missing_field("voiceovers"))?,
        })
    }
}
