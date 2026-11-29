pub use crate::prelude::*;

/// Another workspace of the partner has this external id: `workspaceId` is that workspace. Nothing was created or changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ExternalIdTakenEncoded {
    /// The kind of object, always `ExternalIdTaken`.
    #[serde(rename = "_tag")]
    pub tag: ExternalIdTakenEncodedTag,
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
    /// The id of the partner's workspace that has this external id.
    #[serde(rename = "workspaceId")]
    #[serde(default)]
    pub workspace_id: String,
}

impl ExternalIdTakenEncoded {
    pub fn builder() -> ExternalIdTakenEncodedBuilder {
        <ExternalIdTakenEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ExternalIdTakenEncodedBuilder {
    tag: Option<ExternalIdTakenEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    workspace_id: Option<String>,
}

impl ExternalIdTakenEncodedBuilder {
    pub fn tag(mut self, value: ExternalIdTakenEncodedTag) -> Self {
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

    pub fn workspace_id(mut self, value: impl Into<String>) -> Self {
        self.workspace_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ExternalIdTakenEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ExternalIdTakenEncodedBuilder::tag)
    /// - [`workspace_id`](ExternalIdTakenEncodedBuilder::workspace_id)
    pub fn build(self) -> Result<ExternalIdTakenEncoded, BuildError> {
        Ok(ExternalIdTakenEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            workspace_id: self
                .workspace_id
                .ok_or_else(|| BuildError::missing_field("workspace_id"))?,
        })
    }
}
