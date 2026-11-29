pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct TextProviderChange {
    /// The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
    #[serde(rename = "apiKey")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    /// The API's base address, public HTTPS, 2048 characters at most: `https://api.anthropic.com` for Anthropic, which `/v1/messages` follows; for an OpenAI-compatible endpoint, the one `/chat/completions` follows, such as `https://text.example.com/v1`. Left out, the provider's own address; `openai-compatible` has none, and needs it.
    #[serde(rename = "baseUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// The API it speaks, read only when `provider` is left out: `anthropic` names Anthropic, `openai-compatible` (or nothing) another endpoint.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<TextProviderKind>,
    /// The model the provider is asked for, on one line, 200 characters at most.
    #[serde(default)]
    pub model: String,
    /// The provider by name, which sets the API it speaks and its default address. Left out, `kind` says it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<AiProvider>,
}

impl TextProviderChange {
    pub fn builder() -> TextProviderChangeBuilder {
        <TextProviderChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TextProviderChangeBuilder {
    api_key: Option<String>,
    base_url: Option<String>,
    kind: Option<TextProviderKind>,
    model: Option<String>,
    provider: Option<AiProvider>,
}

impl TextProviderChangeBuilder {
    pub fn api_key(mut self, value: impl Into<String>) -> Self {
        self.api_key = Some(value.into());
        self
    }

    pub fn base_url(mut self, value: impl Into<String>) -> Self {
        self.base_url = Some(value.into());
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

    /// Consumes the builder and constructs a [`TextProviderChange`].
    /// This method will fail if any of the following fields are not set:
    /// - [`model`](TextProviderChangeBuilder::model)
    pub fn build(self) -> Result<TextProviderChange, BuildError> {
        Ok(TextProviderChange {
            api_key: self.api_key,
            base_url: self.base_url,
            kind: self.kind,
            model: self
                .model
                .ok_or_else(|| BuildError::missing_field("model"))?,
            provider: self.provider,
        })
    }
}
