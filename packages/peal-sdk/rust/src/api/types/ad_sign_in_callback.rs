pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AdSignInCallback {
    /// The `code` the network's page sent back, when the person allowed Peal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// The `error` the network's page sent back, when the person refused or the sign-in failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The `state` the network's page sent back.
    #[serde(default)]
    pub state: String,
}

impl AdSignInCallback {
    pub fn builder() -> AdSignInCallbackBuilder {
        <AdSignInCallbackBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdSignInCallbackBuilder {
    code: Option<String>,
    error: Option<String>,
    state: Option<String>,
}

impl AdSignInCallbackBuilder {
    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn error(mut self, value: impl Into<String>) -> Self {
        self.error = Some(value.into());
        self
    }

    pub fn state(mut self, value: impl Into<String>) -> Self {
        self.state = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`AdSignInCallback`].
    /// This method will fail if any of the following fields are not set:
    /// - [`state`](AdSignInCallbackBuilder::state)
    pub fn build(self) -> Result<AdSignInCallback, BuildError> {
        Ok(AdSignInCallback {
            code: self.code,
            error: self.error,
            state: self
                .state
                .ok_or_else(|| BuildError::missing_field("state"))?,
        })
    }
}
