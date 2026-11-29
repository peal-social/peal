pub use crate::prelude::*;

/// Query parameters for outcome
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct OutcomeQueryRequest {
    /// How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wait: Option<String>,
}

impl OutcomeQueryRequest {
    pub fn builder() -> OutcomeQueryRequestBuilder {
        <OutcomeQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct OutcomeQueryRequestBuilder {
    wait: Option<String>,
}

impl OutcomeQueryRequestBuilder {
    pub fn wait(mut self, value: impl Into<String>) -> Self {
        self.wait = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`OutcomeQueryRequest`].
    pub fn build(self) -> Result<OutcomeQueryRequest, BuildError> {
        Ok(OutcomeQueryRequest { wait: self.wait })
    }
}
