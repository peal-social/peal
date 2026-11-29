pub use crate::prelude::*;

/// A provider the workspace connected with a key of its own: where it is reached, and that its key is kept. The key is never shown. What the workspace uses it for is `assistant.models`' to say.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AiProviderConnection {
    /// Where the provider is reached: its own address, or the one the workspace gave, such as a proxy's. Each use's address follows from it.
    #[serde(rename = "baseUrl")]
    #[serde(default)]
    pub base_url: String,
    /// Always true: a key is stored. Peal never shows it again.
    #[serde(rename = "keySet")]
    #[serde(default)]
    pub key_set: bool,
    /// Whether the stored key can no longer be read (the server's keys changed). It must then be typed again.
    #[serde(rename = "keyUnreadable")]
    #[serde(default)]
    pub key_unreadable: bool,
    /// The provider.
    pub provider: AiProvider,
    /// When the settings were last saved, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
}

impl AiProviderConnection {
    pub fn builder() -> AiProviderConnectionBuilder {
        <AiProviderConnectionBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AiProviderConnectionBuilder {
    base_url: Option<String>,
    key_set: Option<bool>,
    key_unreadable: Option<bool>,
    provider: Option<AiProvider>,
    updated_at: Option<DateTime<FixedOffset>>,
}

impl AiProviderConnectionBuilder {
    pub fn base_url(mut self, value: impl Into<String>) -> Self {
        self.base_url = Some(value.into());
        self
    }

    pub fn key_set(mut self, value: bool) -> Self {
        self.key_set = Some(value);
        self
    }

    pub fn key_unreadable(mut self, value: bool) -> Self {
        self.key_unreadable = Some(value);
        self
    }

    pub fn provider(mut self, value: AiProvider) -> Self {
        self.provider = Some(value);
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AiProviderConnection`].
    /// This method will fail if any of the following fields are not set:
    /// - [`base_url`](AiProviderConnectionBuilder::base_url)
    /// - [`key_set`](AiProviderConnectionBuilder::key_set)
    /// - [`key_unreadable`](AiProviderConnectionBuilder::key_unreadable)
    /// - [`provider`](AiProviderConnectionBuilder::provider)
    /// - [`updated_at`](AiProviderConnectionBuilder::updated_at)
    pub fn build(self) -> Result<AiProviderConnection, BuildError> {
        Ok(AiProviderConnection {
            base_url: self
                .base_url
                .ok_or_else(|| BuildError::missing_field("base_url"))?,
            key_set: self
                .key_set
                .ok_or_else(|| BuildError::missing_field("key_set"))?,
            key_unreadable: self
                .key_unreadable
                .ok_or_else(|| BuildError::missing_field("key_unreadable"))?,
            provider: self
                .provider
                .ok_or_else(|| BuildError::missing_field("provider"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
        })
    }
}
