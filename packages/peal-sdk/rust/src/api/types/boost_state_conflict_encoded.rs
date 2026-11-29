pub use crate::prelude::*;

/// The boost stands where this cannot be done (`state`): a boost that failed, ended or was stopped does not run again, and only a paused one resumes.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct BoostStateConflictEncoded {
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
    /// Where the boost stands, a value of `BoostState`: `requested`, `active`, `paused`, `ended`, `stopped`, `failed` or `unconfirmed`.
    #[serde(default)]
    pub state: String,
}

impl BoostStateConflictEncoded {
    pub fn builder() -> BoostStateConflictEncodedBuilder {
        <BoostStateConflictEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BoostStateConflictEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    state: Option<String>,
}

impl BoostStateConflictEncodedBuilder {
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

    pub fn state(mut self, value: impl Into<String>) -> Self {
        self.state = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`BoostStateConflictEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`state`](BoostStateConflictEncodedBuilder::state)
    pub fn build(self) -> Result<BoostStateConflictEncoded, BuildError> {
        Ok(BoostStateConflictEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            state: self
                .state
                .ok_or_else(|| BuildError::missing_field("state"))?,
        })
    }
}
