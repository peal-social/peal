pub use crate::prelude::*;

/// The text provider a workspace brought: the API it speaks, where its drafts go and which model is asked. Its key is never shown.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct TextProvider {
    /// Where the provider is reached, a public HTTPS address of 2048 characters at most. The drafts go there.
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
    /// The API the provider speaks.
    pub kind: TextProviderKind,
    /// The model the provider is asked for.
    #[serde(default)]
    pub model: String,
    /// The provider by name. One saved before providers had names reads as its kind's: `anthropic`, else `openai-compatible`.
    pub provider: AiProvider,
    /// When the settings were last saved, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
}

impl TextProvider {
    pub fn builder() -> TextProviderBuilder {
        <TextProviderBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TextProviderBuilder {
    base_url: Option<String>,
    key_set: Option<bool>,
    key_unreadable: Option<bool>,
    kind: Option<TextProviderKind>,
    model: Option<String>,
    provider: Option<AiProvider>,
    updated_at: Option<DateTime<FixedOffset>>,
}

impl TextProviderBuilder {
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

    pub fn kind(mut self, value: TextProviderKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn model(mut self, value: impl Into<String>) -> Self {
        self.model = Some(value.into());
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

    /// Consumes the builder and constructs a [`TextProvider`].
    /// This method will fail if any of the following fields are not set:
    /// - [`base_url`](TextProviderBuilder::base_url)
    /// - [`key_set`](TextProviderBuilder::key_set)
    /// - [`key_unreadable`](TextProviderBuilder::key_unreadable)
    /// - [`kind`](TextProviderBuilder::kind)
    /// - [`model`](TextProviderBuilder::model)
    /// - [`provider`](TextProviderBuilder::provider)
    /// - [`updated_at`](TextProviderBuilder::updated_at)
    pub fn build(self) -> Result<TextProvider, BuildError> {
        Ok(TextProvider {
            base_url: self
                .base_url
                .ok_or_else(|| BuildError::missing_field("base_url"))?,
            key_set: self
                .key_set
                .ok_or_else(|| BuildError::missing_field("key_set"))?,
            key_unreadable: self
                .key_unreadable
                .ok_or_else(|| BuildError::missing_field("key_unreadable"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            model: self
                .model
                .ok_or_else(|| BuildError::missing_field("model"))?,
            provider: self
                .provider
                .ok_or_else(|| BuildError::missing_field("provider"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
        })
    }
}
