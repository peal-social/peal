pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ConnectCallback {
    /// The `code` query parameter the platform added, when the sign-in went through. 2048 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// The `error` query parameter the platform added, when the sign-in did not go through. 256 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The `iss` query parameter, the issuer Bluesky adds. 2048 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iss: Option<String>,
    /// The `state` query parameter, which names the connection. 1 to 256 characters.
    #[serde(default)]
    pub state: String,
}

impl ConnectCallback {
    pub fn builder() -> ConnectCallbackBuilder {
        <ConnectCallbackBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ConnectCallbackBuilder {
    code: Option<String>,
    error: Option<String>,
    iss: Option<String>,
    state: Option<String>,
}

impl ConnectCallbackBuilder {
    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn error(mut self, value: impl Into<String>) -> Self {
        self.error = Some(value.into());
        self
    }

    pub fn iss(mut self, value: impl Into<String>) -> Self {
        self.iss = Some(value.into());
        self
    }

    pub fn state(mut self, value: impl Into<String>) -> Self {
        self.state = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ConnectCallback`].
    /// This method will fail if any of the following fields are not set:
    /// - [`state`](ConnectCallbackBuilder::state)
    pub fn build(self) -> Result<ConnectCallback, BuildError> {
        Ok(ConnectCallback {
            code: self.code,
            error: self.error,
            iss: self.iss,
            state: self
                .state
                .ok_or_else(|| BuildError::missing_field("state"))?,
        })
    }
}
