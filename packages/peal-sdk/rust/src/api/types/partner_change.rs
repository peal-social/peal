pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartnerChange {
    /// The accent colour, as `#RRGGBB`, with at least 3:1 contrast against white and against `#FAFAF9`. Null removes it.
    #[serde(rename = "accentColor")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent_color: Option<String>,
    /// The logo's HTTPS address, 2048 characters at most, shown from there on the hosted pages. Null removes it.
    #[serde(rename = "logoUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo_url: Option<String>,
    /// The partner's name, which its customers read on the hosted pages: from 1 to 80 characters.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// The origins a hosted page may send a customer back to, 20 at most, in place of the whole list. Each is an origin as browsers write it (`https://app.example.com`).
    #[serde(rename = "returnOrigins")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub return_origins: Option<Vec<String>>,
}

impl PartnerChange {
    pub fn builder() -> PartnerChangeBuilder {
        <PartnerChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerChangeBuilder {
    accent_color: Option<String>,
    logo_url: Option<String>,
    name: Option<String>,
    return_origins: Option<Vec<String>>,
}

impl PartnerChangeBuilder {
    pub fn accent_color(mut self, value: impl Into<String>) -> Self {
        self.accent_color = Some(value.into());
        self
    }

    pub fn logo_url(mut self, value: impl Into<String>) -> Self {
        self.logo_url = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn return_origins(mut self, value: Vec<String>) -> Self {
        self.return_origins = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartnerChange`].
    pub fn build(self) -> Result<PartnerChange, BuildError> {
        Ok(PartnerChange {
            accent_color: self.accent_color,
            logo_url: self.logo_url,
            name: self.name,
            return_origins: self.return_origins,
        })
    }
}
