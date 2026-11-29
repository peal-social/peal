pub use crate::prelude::*;

/// The workspace's partner account still owns `owned` workspaces: delete each through the partner API first. Nothing was deleted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PartnerOwnsWorkspacesEncoded {
    /// The kind of object, always `PartnerOwnsWorkspaces`.
    #[serde(rename = "_tag")]
    pub tag: PartnerOwnsWorkspacesEncodedTag,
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
    /// How many workspaces the partner account still owns.
    #[serde(default)]
    pub owned: i64,
}

impl PartnerOwnsWorkspacesEncoded {
    pub fn builder() -> PartnerOwnsWorkspacesEncodedBuilder {
        <PartnerOwnsWorkspacesEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerOwnsWorkspacesEncodedBuilder {
    tag: Option<PartnerOwnsWorkspacesEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    owned: Option<i64>,
}

impl PartnerOwnsWorkspacesEncodedBuilder {
    pub fn tag(mut self, value: PartnerOwnsWorkspacesEncodedTag) -> Self {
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

    pub fn owned(mut self, value: i64) -> Self {
        self.owned = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartnerOwnsWorkspacesEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](PartnerOwnsWorkspacesEncodedBuilder::tag)
    /// - [`owned`](PartnerOwnsWorkspacesEncodedBuilder::owned)
    pub fn build(self) -> Result<PartnerOwnsWorkspacesEncoded, BuildError> {
        Ok(PartnerOwnsWorkspacesEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            owned: self
                .owned
                .ok_or_else(|| BuildError::missing_field("owned"))?,
        })
    }
}
