pub use crate::prelude::*;

/// A header in a change of an endpoint's list. Without `value`, it keeps the value the endpoint has under that name.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WebhookHeaderChange {
    /// The header's name: an HTTP token of 64 characters at most, neither one Peal sets nor one that changes how the request is delivered.
    #[serde(default)]
    pub name: String,
    /// The header's value: visible ASCII on one line, 1024 characters at most, spaces inside it but at neither end. Write-only: sent with each delivery, never shown again. Left out, the header keeps the value the endpoint has under that name, whatever its case.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

impl WebhookHeaderChange {
    pub fn builder() -> WebhookHeaderChangeBuilder {
        <WebhookHeaderChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookHeaderChangeBuilder {
    name: Option<String>,
    value: Option<String>,
}

impl WebhookHeaderChangeBuilder {
    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn value(mut self, value: impl Into<String>) -> Self {
        self.value = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`WebhookHeaderChange`].
    /// This method will fail if any of the following fields are not set:
    /// - [`name`](WebhookHeaderChangeBuilder::name)
    pub fn build(self) -> Result<WebhookHeaderChange, BuildError> {
        Ok(WebhookHeaderChange {
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            value: self.value,
        })
    }
}
