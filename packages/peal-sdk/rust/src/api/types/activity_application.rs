pub use crate::prelude::*;

/// The API key or the OAuth client a request came through.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ActivityApplication {
    /// The key's id, or the OAuth client's `client_id`.
    #[serde(default)]
    pub id: String,
    /// The name the key or the client had then. Null when it had none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl ActivityApplication {
    pub fn builder() -> ActivityApplicationBuilder {
        <ActivityApplicationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ActivityApplicationBuilder {
    id: Option<String>,
    name: Option<String>,
}

impl ActivityApplicationBuilder {
    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ActivityApplication`].
    /// This method will fail if any of the following fields are not set:
    /// - [`id`](ActivityApplicationBuilder::id)
    pub fn build(self) -> Result<ActivityApplication, BuildError> {
        Ok(ActivityApplication {
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            name: self.name,
        })
    }
}
