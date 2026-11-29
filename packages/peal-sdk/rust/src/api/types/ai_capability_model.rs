pub use crate::prelude::*;

/// What the workspace uses for one use: the provider it connected and the model asked, or null for both when it chose none, and its requests then go to the server's model, when `serverModel` says there is one, or to nobody.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AiCapabilityModel {
    /// The use.
    pub capability: AiCapability,
    /// The model asked for this use, or null when none is chosen.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// The connected provider chosen for this use, or null when none is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<AiProvider>,
    /// Whether the server's operator set up a model of their own for this use, which works for the workspace while it chooses none.
    #[serde(rename = "serverModel")]
    #[serde(default)]
    pub server_model: bool,
    /// When the choice was saved, in UTC (ISO 8601), or null while there is none.
    #[serde(rename = "updatedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub updated_at: Option<DateTime<FixedOffset>>,
}

impl AiCapabilityModel {
    pub fn builder() -> AiCapabilityModelBuilder {
        <AiCapabilityModelBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AiCapabilityModelBuilder {
    capability: Option<AiCapability>,
    model: Option<String>,
    provider: Option<AiProvider>,
    server_model: Option<bool>,
    updated_at: Option<DateTime<FixedOffset>>,
}

impl AiCapabilityModelBuilder {
    pub fn capability(mut self, value: AiCapability) -> Self {
        self.capability = Some(value);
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

    pub fn server_model(mut self, value: bool) -> Self {
        self.server_model = Some(value);
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AiCapabilityModel`].
    /// This method will fail if any of the following fields are not set:
    /// - [`capability`](AiCapabilityModelBuilder::capability)
    /// - [`server_model`](AiCapabilityModelBuilder::server_model)
    pub fn build(self) -> Result<AiCapabilityModel, BuildError> {
        Ok(AiCapabilityModel {
            capability: self
                .capability
                .ok_or_else(|| BuildError::missing_field("capability"))?,
            model: self.model,
            provider: self.provider,
            server_model: self
                .server_model
                .ok_or_else(|| BuildError::missing_field("server_model"))?,
            updated_at: self.updated_at,
        })
    }
}
