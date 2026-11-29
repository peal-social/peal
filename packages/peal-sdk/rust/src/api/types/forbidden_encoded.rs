pub use crate::prelude::*;

/// The credentials are valid but do not allow this request. `reason` says why: the OAuth client was not given the scope the request takes (`missingScope`, with `scope` and `permission`: the user connects the client again and allows it), the member's role or the API key lacks a permission (`missingPermission`, with `permission`: an owner or an admin changes the role, or creates a key with it), only a person in their own session may do it (`personRequired`), the key or token belongs to another workspace (`wrongWorkspace`), the account is suspended (`suspended`), a browser sent the cookie from another site (`untrustedOrigin`), or the workspace requires two-step verification and the member's account does not have it on (`twoStepRequired`: they turn it on in the web app's account settings, and their sessions, applications and command line work again at once; API keys are never refused for it).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ForbiddenEncoded {
    /// The kind of object, always `Forbidden`.
    #[serde(rename = "_tag")]
    pub tag: ForbiddenEncodedTag,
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
    /// The permission the request takes, when one is missing (`missingScope`, `missingPermission`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permission: Option<Permission>,
    /// Why the credentials were refused.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<ForbiddenReason>,
    /// The OAuth scope that carries `permission`, when the client lacks it (`missingScope`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
}

impl ForbiddenEncoded {
    pub fn builder() -> ForbiddenEncodedBuilder {
        <ForbiddenEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ForbiddenEncodedBuilder {
    tag: Option<ForbiddenEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    permission: Option<Permission>,
    reason: Option<ForbiddenReason>,
    scope: Option<String>,
}

impl ForbiddenEncodedBuilder {
    pub fn tag(mut self, value: ForbiddenEncodedTag) -> Self {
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

    pub fn permission(mut self, value: Permission) -> Self {
        self.permission = Some(value);
        self
    }

    pub fn reason(mut self, value: ForbiddenReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn scope(mut self, value: impl Into<String>) -> Self {
        self.scope = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ForbiddenEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ForbiddenEncodedBuilder::tag)
    pub fn build(self) -> Result<ForbiddenEncoded, BuildError> {
        Ok(ForbiddenEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            permission: self.permission,
            reason: self.reason,
            scope: self.scope,
        })
    }
}
