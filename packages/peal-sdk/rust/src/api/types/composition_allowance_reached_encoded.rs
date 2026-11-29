pub use crate::prelude::*;

/// The workspace asked for `dailyLimit` slide videos today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing was asked.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct CompositionAllowanceReachedEncoded {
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
    /// How many slide videos a workspace may ask for each day.
    #[serde(rename = "dailyLimit")]
    #[serde(default)]
    pub daily_limit: i64,
    /// When the day's count starts again, at midnight UTC (ISO 8601).
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
}

impl CompositionAllowanceReachedEncoded {
    pub fn builder() -> CompositionAllowanceReachedEncodedBuilder {
        <CompositionAllowanceReachedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CompositionAllowanceReachedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    daily_limit: Option<i64>,
    resets_at: Option<DateTime<FixedOffset>>,
}

impl CompositionAllowanceReachedEncodedBuilder {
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

    pub fn daily_limit(mut self, value: i64) -> Self {
        self.daily_limit = Some(value);
        self
    }

    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CompositionAllowanceReachedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`daily_limit`](CompositionAllowanceReachedEncodedBuilder::daily_limit)
    /// - [`resets_at`](CompositionAllowanceReachedEncodedBuilder::resets_at)
    pub fn build(self) -> Result<CompositionAllowanceReachedEncoded, BuildError> {
        Ok(CompositionAllowanceReachedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            daily_limit: self
                .daily_limit
                .ok_or_else(|| BuildError::missing_field("daily_limit"))?,
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
        })
    }
}
