pub use crate::prelude::*;

/// One attempt at publishing a post on one of its channels.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PublicationAttempt {
    /// The attempt's number in its round, from 1.
    #[serde(default)]
    pub attempt: i64,
    /// When the attempt ended, in UTC (ISO 8601).
    #[serde(rename = "finishedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub finished_at: DateTime<FixedOffset>,
    /// The place of the part it sent, from 0 (the first part).
    #[serde(default)]
    pub part: i64,
    /// The code behind a refusal, for support and for programs that tell refusals apart more finely than `result`: the platform's own error code as it gave it (`duplicate`, `190`, `quotaExceeded`), or Peal's when Peal refused before calling the platform. Null when the attempt was not refused, or the refusal has no code. Codes are the platforms', and change with them.
    #[serde(rename = "refusalCode")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refusal_code: Option<String>,
    /// How it ended.
    pub result: AttemptResult,
    /// When Peal tried again, in UTC (ISO 8601). Null when it did not.
    #[serde(rename = "retryAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub retry_at: Option<DateTime<FixedOffset>>,
    /// The round it belongs to: 1, and one more for each repost.
    #[serde(default)]
    pub round: i64,
    /// When the attempt started, in UTC (ISO 8601).
    #[serde(rename = "startedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub started_at: DateTime<FixedOffset>,
    /// The id of the target, the post on one channel, it was for.
    #[serde(rename = "targetId")]
    #[serde(default)]
    pub target_id: String,
}

impl PublicationAttempt {
    pub fn builder() -> PublicationAttemptBuilder {
        <PublicationAttemptBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PublicationAttemptBuilder {
    attempt: Option<i64>,
    finished_at: Option<DateTime<FixedOffset>>,
    part: Option<i64>,
    refusal_code: Option<String>,
    result: Option<AttemptResult>,
    retry_at: Option<DateTime<FixedOffset>>,
    round: Option<i64>,
    started_at: Option<DateTime<FixedOffset>>,
    target_id: Option<String>,
}

impl PublicationAttemptBuilder {
    pub fn attempt(mut self, value: i64) -> Self {
        self.attempt = Some(value);
        self
    }

    pub fn finished_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.finished_at = Some(value);
        self
    }

    pub fn part(mut self, value: i64) -> Self {
        self.part = Some(value);
        self
    }

    pub fn refusal_code(mut self, value: impl Into<String>) -> Self {
        self.refusal_code = Some(value.into());
        self
    }

    pub fn result(mut self, value: AttemptResult) -> Self {
        self.result = Some(value);
        self
    }

    pub fn retry_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.retry_at = Some(value);
        self
    }

    pub fn round(mut self, value: i64) -> Self {
        self.round = Some(value);
        self
    }

    pub fn started_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.started_at = Some(value);
        self
    }

    pub fn target_id(mut self, value: impl Into<String>) -> Self {
        self.target_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PublicationAttempt`].
    /// This method will fail if any of the following fields are not set:
    /// - [`attempt`](PublicationAttemptBuilder::attempt)
    /// - [`finished_at`](PublicationAttemptBuilder::finished_at)
    /// - [`part`](PublicationAttemptBuilder::part)
    /// - [`result`](PublicationAttemptBuilder::result)
    /// - [`round`](PublicationAttemptBuilder::round)
    /// - [`started_at`](PublicationAttemptBuilder::started_at)
    /// - [`target_id`](PublicationAttemptBuilder::target_id)
    pub fn build(self) -> Result<PublicationAttempt, BuildError> {
        Ok(PublicationAttempt {
            attempt: self
                .attempt
                .ok_or_else(|| BuildError::missing_field("attempt"))?,
            finished_at: self
                .finished_at
                .ok_or_else(|| BuildError::missing_field("finished_at"))?,
            part: self.part.ok_or_else(|| BuildError::missing_field("part"))?,
            refusal_code: self.refusal_code,
            result: self
                .result
                .ok_or_else(|| BuildError::missing_field("result"))?,
            retry_at: self.retry_at,
            round: self
                .round
                .ok_or_else(|| BuildError::missing_field("round"))?,
            started_at: self
                .started_at
                .ok_or_else(|| BuildError::missing_field("started_at"))?,
            target_id: self
                .target_id
                .ok_or_else(|| BuildError::missing_field("target_id"))?,
        })
    }
}
