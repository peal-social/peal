pub use crate::prelude::*;

/// A value cannot be kept; `field` names it. A name is empty, too long or holds control characters; a logo is not an HTTPS URL on the default port; an accent colour is not `#RRGGBB`, or has less than 3:1 contrast against white or against `#FAFAF9`; a return origin is not an origin (scheme, host and port: HTTPS, or HTTP on this machine alone), or there are more than a partner registers; a partner key was asked for a permission only people hold. Nothing was saved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PartnerDetailsInvalidEncoded {
    /// The kind of object, always `PartnerDetailsInvalid`.
    #[serde(rename = "_tag")]
    pub tag: PartnerDetailsInvalidEncodedTag,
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
    /// The field whose value cannot be kept.
    pub field: PartnerDetailField,
}

impl PartnerDetailsInvalidEncoded {
    pub fn builder() -> PartnerDetailsInvalidEncodedBuilder {
        <PartnerDetailsInvalidEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerDetailsInvalidEncodedBuilder {
    tag: Option<PartnerDetailsInvalidEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    field: Option<PartnerDetailField>,
}

impl PartnerDetailsInvalidEncodedBuilder {
    pub fn tag(mut self, value: PartnerDetailsInvalidEncodedTag) -> Self {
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

    pub fn field(mut self, value: PartnerDetailField) -> Self {
        self.field = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartnerDetailsInvalidEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](PartnerDetailsInvalidEncodedBuilder::tag)
    /// - [`field`](PartnerDetailsInvalidEncodedBuilder::field)
    pub fn build(self) -> Result<PartnerDetailsInvalidEncoded, BuildError> {
        Ok(PartnerDetailsInvalidEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            field: self
                .field
                .ok_or_else(|| BuildError::missing_field("field"))?,
        })
    }
}
