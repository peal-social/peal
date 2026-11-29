pub use crate::prelude::*;

/// Query parameters for listWorkspaces
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartnerListWorkspacesQueryRequest {
    /// The `next` of the page before, as it was answered, for the next page. The first page when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    /// Only the workspace with this external id, exactly.
    #[serde(rename = "externalId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_id: Option<String>,
    /// How many workspaces to answer, from 1 to 100. 50 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Only the workspaces whose name holds this text, whatever its case.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl PartnerListWorkspacesQueryRequest {
    pub fn builder() -> PartnerListWorkspacesQueryRequestBuilder {
        <PartnerListWorkspacesQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerListWorkspacesQueryRequestBuilder {
    before: Option<String>,
    external_id: Option<String>,
    limit: Option<String>,
    name: Option<String>,
}

impl PartnerListWorkspacesQueryRequestBuilder {
    pub fn before(mut self, value: impl Into<String>) -> Self {
        self.before = Some(value.into());
        self
    }

    pub fn external_id(mut self, value: impl Into<String>) -> Self {
        self.external_id = Some(value.into());
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PartnerListWorkspacesQueryRequest`].
    pub fn build(self) -> Result<PartnerListWorkspacesQueryRequest, BuildError> {
        Ok(PartnerListWorkspacesQueryRequest {
            before: self.before,
            external_id: self.external_id,
            limit: self.limit,
            name: self.name,
        })
    }
}
