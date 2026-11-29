pub use crate::prelude::*;

/// The workspace's own image provider refused its key, its account, its model or its address, answered with a redirect, which Peal never follows (the address is not the API's), or its key must be typed again (`reason`, and the provider's `status` when it answered). Nothing was spent of Peal's assistant requests. Fix the settings in the workspace's assistant settings (`PUT /api/v1/assistant/image-provider`, which needs assistant:configure), or remove them to make images with the server's model again.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ImageProviderRefusedEncoded {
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
    /// `settingsRefused`: the provider refused the key, the account, the model or the address. `redirected`: it answered with a redirect, which Peal never follows; the address lacks the API's host or version. `addressRefused`: the address is one Peal sends nothing to (not public, or a name that does not resolve). `keyUnreadable`: the stored key can no longer be read; type it again.
    pub reason: ImageProviderRefusedEncodedReason,
    /// The HTTP status the provider answered: 401, 402, 403 or 404 for `settingsRefused`, a 3xx for `redirected`. Null for `addressRefused` and `keyUnreadable`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<i64>,
}

impl ImageProviderRefusedEncoded {
    pub fn builder() -> ImageProviderRefusedEncodedBuilder {
        <ImageProviderRefusedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ImageProviderRefusedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<ImageProviderRefusedEncodedReason>,
    status: Option<i64>,
}

impl ImageProviderRefusedEncodedBuilder {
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

    pub fn reason(mut self, value: ImageProviderRefusedEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn status(mut self, value: i64) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ImageProviderRefusedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](ImageProviderRefusedEncodedBuilder::reason)
    pub fn build(self) -> Result<ImageProviderRefusedEncoded, BuildError> {
        Ok(ImageProviderRefusedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
            status: self.status,
        })
    }
}
