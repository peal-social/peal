pub use crate::prelude::*;

/// The request names no workspace, and its credential belongs to none: send the workspace's id in the `Peal-Workspace` header, as a session, the command line's sign-in and a partner key do. An API key or an application bound to a workspace need not. Nothing was done.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct WorkspaceRequiredEncoded {
    /// The kind of object, always `WorkspaceRequired`.
    #[serde(rename = "_tag")]
    pub tag: WorkspaceRequiredEncodedTag,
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

impl WorkspaceRequiredEncoded {
    pub fn builder() -> WorkspaceRequiredEncodedBuilder {
        <WorkspaceRequiredEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WorkspaceRequiredEncodedBuilder {
    tag: Option<WorkspaceRequiredEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl WorkspaceRequiredEncodedBuilder {
    pub fn tag(mut self, value: WorkspaceRequiredEncodedTag) -> Self {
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

    /// Consumes the builder and constructs a [`WorkspaceRequiredEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](WorkspaceRequiredEncodedBuilder::tag)
    pub fn build(self) -> Result<WorkspaceRequiredEncoded, BuildError> {
        Ok(WorkspaceRequiredEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
