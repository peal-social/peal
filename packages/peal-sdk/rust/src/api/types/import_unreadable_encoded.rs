pub use crate::prelude::*;

/// The CSV file cannot be read as posts, and nothing was made: `problem` says why, and `column` which column when it is about one.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ImportUnreadableEncoded {
    /// The kind of object, always `ImportUnreadable`.
    #[serde(rename = "_tag")]
    pub tag: ImportUnreadableEncodedTag,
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
    /// The column the problem is about, as the file names it; null when it is about no column.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<String>,
    /// Why the file cannot be read.
    pub problem: ImportProblem,
}

impl ImportUnreadableEncoded {
    pub fn builder() -> ImportUnreadableEncodedBuilder {
        <ImportUnreadableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ImportUnreadableEncodedBuilder {
    tag: Option<ImportUnreadableEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    column: Option<String>,
    problem: Option<ImportProblem>,
}

impl ImportUnreadableEncodedBuilder {
    pub fn tag(mut self, value: ImportUnreadableEncodedTag) -> Self {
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

    pub fn column(mut self, value: impl Into<String>) -> Self {
        self.column = Some(value.into());
        self
    }

    pub fn problem(mut self, value: ImportProblem) -> Self {
        self.problem = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ImportUnreadableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ImportUnreadableEncodedBuilder::tag)
    /// - [`problem`](ImportUnreadableEncodedBuilder::problem)
    pub fn build(self) -> Result<ImportUnreadableEncoded, BuildError> {
        Ok(ImportUnreadableEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            column: self.column,
            problem: self
                .problem
                .ok_or_else(|| BuildError::missing_field("problem"))?,
        })
    }
}
