pub use crate::prelude::*;

/// Only an endpoint of the `partner` scope hears more than its own workspace, so only it takes `workspaceIds`; a filter is a list of ids, so many at most. `field` names the filter refused: nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct WebhookFilterRefusedEncoded {
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The filter refused.
    pub field: WebhookFilterRefusedEncodedField,
}

impl WebhookFilterRefusedEncoded {
    pub fn builder() -> WebhookFilterRefusedEncodedBuilder {
        <WebhookFilterRefusedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WebhookFilterRefusedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    field: Option<WebhookFilterRefusedEncodedField>,
}

impl WebhookFilterRefusedEncodedBuilder {
    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn message(mut self, value: impl Into<String>) -> Self {
        self.message = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn field(mut self, value: WebhookFilterRefusedEncodedField) -> Self {
        self.field = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`WebhookFilterRefusedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`field`](WebhookFilterRefusedEncodedBuilder::field)
    pub fn build(self) -> Result<WebhookFilterRefusedEncoded, BuildError> {
        Ok(WebhookFilterRefusedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            field: self
                .field
                .ok_or_else(|| BuildError::missing_field("field"))?,
        })
    }
}
