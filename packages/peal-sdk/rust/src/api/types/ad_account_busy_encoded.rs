pub use crate::prelude::*;

/// The ad account has `boosts` boosts that run, may run or are being made, or, for a disconnection, are paused: they are stopped before the account is disconnected or its spending turned off, so nothing spends that Peal no longer follows.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdAccountBusyEncoded {
    /// The kind of object, always `AdAccountBusy`.
    #[serde(rename = "_tag")]
    pub tag: AdAccountBusyEncodedTag,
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
    /// How many boosts of the ad account run, may run or are being made, or, for a disconnection, are paused. Stop them first.
    #[serde(default)]
    pub boosts: i64,
}

impl AdAccountBusyEncoded {
    pub fn builder() -> AdAccountBusyEncodedBuilder {
        <AdAccountBusyEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAccountBusyEncodedBuilder {
    tag: Option<AdAccountBusyEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    boosts: Option<i64>,
}

impl AdAccountBusyEncodedBuilder {
    pub fn tag(mut self, value: AdAccountBusyEncodedTag) -> Self {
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

    pub fn boosts(mut self, value: i64) -> Self {
        self.boosts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdAccountBusyEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AdAccountBusyEncodedBuilder::tag)
    /// - [`boosts`](AdAccountBusyEncodedBuilder::boosts)
    pub fn build(self) -> Result<AdAccountBusyEncoded, BuildError> {
        Ok(AdAccountBusyEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            boosts: self
                .boosts
                .ok_or_else(|| BuildError::missing_field("boosts"))?,
        })
    }
}
