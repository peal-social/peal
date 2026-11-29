pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AiProviderConnectionChange {
    /// The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored for this provider that can be read and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
    #[serde(rename = "apiKey")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    /// Where the provider is reached, public HTTPS, 2048 characters at most. Left out, its own address; `openai-compatible` has none, and needs the one `/chat/completions` and `/images/generations` follow, such as `https://ai.example.com/v1`.
    #[serde(rename = "baseUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
}

impl AiProviderConnectionChange {
    pub fn builder() -> AiProviderConnectionChangeBuilder {
        <AiProviderConnectionChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AiProviderConnectionChangeBuilder {
    api_key: Option<String>,
    base_url: Option<String>,
}

impl AiProviderConnectionChangeBuilder {
    pub fn api_key(mut self, value: impl Into<String>) -> Self {
        self.api_key = Some(value.into());
        self
    }

    pub fn base_url(mut self, value: impl Into<String>) -> Self {
        self.base_url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`AiProviderConnectionChange`].
    pub fn build(self) -> Result<AiProviderConnectionChange, BuildError> {
        Ok(AiProviderConnectionChange {
            api_key: self.api_key,
            base_url: self.base_url,
        })
    }
}
