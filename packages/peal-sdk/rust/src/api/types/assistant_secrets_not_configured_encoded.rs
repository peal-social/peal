pub use crate::prelude::*;

/// This server cannot keep a workspace's image or text provider key: its operator has not set the keys that encrypt them (`PEAL_TOKEN_KEYS`). Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AssistantSecretsNotConfiguredEncoded {
    /// The kind of object, always `AssistantSecretsNotConfigured`.
    #[serde(rename = "_tag")]
    pub tag: AssistantSecretsNotConfiguredEncodedTag,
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
}

impl AssistantSecretsNotConfiguredEncoded {
    pub fn builder() -> AssistantSecretsNotConfiguredEncodedBuilder {
        <AssistantSecretsNotConfiguredEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AssistantSecretsNotConfiguredEncodedBuilder {
    tag: Option<AssistantSecretsNotConfiguredEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl AssistantSecretsNotConfiguredEncodedBuilder {
    pub fn tag(mut self, value: AssistantSecretsNotConfiguredEncodedTag) -> Self {
        self.tag = Some(value);
        self
    }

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

    /// Consumes the builder and constructs a [`AssistantSecretsNotConfiguredEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](AssistantSecretsNotConfiguredEncodedBuilder::tag)
    pub fn build(self) -> Result<AssistantSecretsNotConfiguredEncoded, BuildError> {
        Ok(AssistantSecretsNotConfiguredEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
