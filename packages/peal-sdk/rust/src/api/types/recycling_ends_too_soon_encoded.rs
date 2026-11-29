pub use crate::prelude::*;

/// The rule's ending leaves no post to make: its `until` date comes before the next post is due (`firstDueAt`), or its `count` is already reached. Nothing was changed.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RecyclingEndsTooSoonEncoded {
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
    /// When the rule's next post would be due, in UTC (ISO 8601).
    #[serde(rename = "firstDueAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub first_due_at: DateTime<FixedOffset>,
}

impl RecyclingEndsTooSoonEncoded {
    pub fn builder() -> RecyclingEndsTooSoonEncodedBuilder {
        <RecyclingEndsTooSoonEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingEndsTooSoonEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    first_due_at: Option<DateTime<FixedOffset>>,
}

impl RecyclingEndsTooSoonEncodedBuilder {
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

    pub fn first_due_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.first_due_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RecyclingEndsTooSoonEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`first_due_at`](RecyclingEndsTooSoonEncodedBuilder::first_due_at)
    pub fn build(self) -> Result<RecyclingEndsTooSoonEncoded, BuildError> {
        Ok(RecyclingEndsTooSoonEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            first_due_at: self
                .first_due_at
                .ok_or_else(|| BuildError::missing_field("first_due_at"))?,
        })
    }
}
