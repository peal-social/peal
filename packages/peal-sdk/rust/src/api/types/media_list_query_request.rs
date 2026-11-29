pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct MediaListQueryRequest {
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Only media of this kind. Left out, every kind.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<MediaKind>,
    /// How many media to answer, from 1 to 100. 30 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Only media whose file name or description holds this text, whatever its case: 1 to 100 characters. A file added before Peal kept names is found by its description only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub q: Option<MediaQuery>,
}

impl MediaListQueryRequest {
    pub fn builder() -> MediaListQueryRequestBuilder {
        <MediaListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaListQueryRequestBuilder {
    cursor: Option<String>,
    kind: Option<MediaKind>,
    limit: Option<String>,
    q: Option<MediaQuery>,
}

impl MediaListQueryRequestBuilder {
    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn kind(mut self, value: MediaKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn q(mut self, value: MediaQuery) -> Self {
        self.q = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`MediaListQueryRequest`].
    pub fn build(self) -> Result<MediaListQueryRequest, BuildError> {
        Ok(MediaListQueryRequest {
            cursor: self.cursor,
            kind: self.kind,
            limit: self.limit,
            q: self.q,
        })
    }
}
