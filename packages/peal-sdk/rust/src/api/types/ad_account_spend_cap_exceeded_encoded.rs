pub use crate::prelude::*;

/// The ad account's own spend cap, set at its network, leaves `room` once what its boosts already commit is taken off, and the boost would commit `requested`, in minor units of `currency`. Nothing was reserved or sent. The cap is raised at the network, never by Peal.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AdAccountSpendCapExceededEncoded {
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
    /// The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which `requested` and `room` are counted.
    #[serde(default)]
    pub currency: String,
    /// What the boost would commit, in minor units of `currency`.
    #[serde(default)]
    pub requested: i64,
    /// What the account's spend cap leaves once its boosts are counted, in minor units of `currency`.
    #[serde(default)]
    pub room: i64,
}

impl AdAccountSpendCapExceededEncoded {
    pub fn builder() -> AdAccountSpendCapExceededEncodedBuilder {
        <AdAccountSpendCapExceededEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAccountSpendCapExceededEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    currency: Option<String>,
    requested: Option<i64>,
    room: Option<i64>,
}

impl AdAccountSpendCapExceededEncodedBuilder {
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

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn requested(mut self, value: i64) -> Self {
        self.requested = Some(value);
        self
    }

    pub fn room(mut self, value: i64) -> Self {
        self.room = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdAccountSpendCapExceededEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`currency`](AdAccountSpendCapExceededEncodedBuilder::currency)
    /// - [`requested`](AdAccountSpendCapExceededEncodedBuilder::requested)
    /// - [`room`](AdAccountSpendCapExceededEncodedBuilder::room)
    pub fn build(self) -> Result<AdAccountSpendCapExceededEncoded, BuildError> {
        Ok(AdAccountSpendCapExceededEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            currency: self
                .currency
                .ok_or_else(|| BuildError::missing_field("currency"))?,
            requested: self
                .requested
                .ok_or_else(|| BuildError::missing_field("requested"))?,
            room: self.room.ok_or_else(|| BuildError::missing_field("room"))?,
        })
    }
}
