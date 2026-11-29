pub use crate::prelude::*;

/// A signature's name, text, scope and default, as a member writes them.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SignatureDetails {
    /// True to make it the default of its scope, instead of the one that was. Left out, it is no default.
    #[serde(rename = "isDefault")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    /// The signature's name: 60 characters at most, on one line, with no spaces at either end. No other signature of the workspace may have it, whatever its case.
    #[serde(default)]
    pub name: String,
    /// What it is meant for. Left out, the whole workspace.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<SignatureScope>,
    /// The text it adds, 1 to 2000 characters, with no spaces at either end.
    #[serde(default)]
    pub text: String,
}

impl SignatureDetails {
    pub fn builder() -> SignatureDetailsBuilder {
        <SignatureDetailsBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct SignatureDetailsBuilder {
    is_default: Option<bool>,
    name: Option<String>,
    scope: Option<SignatureScope>,
    text: Option<String>,
}

impl SignatureDetailsBuilder {
    pub fn is_default(mut self, value: bool) -> Self {
        self.is_default = Some(value);
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn scope(mut self, value: SignatureScope) -> Self {
        self.scope = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`SignatureDetails`].
    /// This method will fail if any of the following fields are not set:
    /// - [`name`](SignatureDetailsBuilder::name)
    /// - [`text`](SignatureDetailsBuilder::text)
    pub fn build(self) -> Result<SignatureDetails, BuildError> {
        Ok(SignatureDetails {
            is_default: self.is_default,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            scope: self.scope,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
