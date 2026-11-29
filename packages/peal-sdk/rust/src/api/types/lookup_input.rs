pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct LookupInput {
    /// The id of the Pinterest board whose sections are listed, as `pinterestBoards` answers it: digits. `pinterestBoardSections` needs it.
    #[serde(rename = "boardId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub board_id: Option<String>,
    /// The page to read, as the page before named it in `nextCursor`. 512 characters at most. Left out, the first page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// The language titles come in, as a BCP 47 tag such as "fr" or "pt-BR".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// How many items a page holds, from 1 to 50. 25 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<i64>,
    /// A country, as two capital letters (ISO 3166-1 alpha-2). "US" when left out.
    #[serde(rename = "regionCode")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region_code: Option<String>,
    /// The name in a LinkedIn page's address (linkedin.com/company/<name>): 1 to 100 characters, without spaces, /, ? or #.
    #[serde(rename = "vanityName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vanity_name: Option<String>,
}

impl LookupInput {
    pub fn builder() -> LookupInputBuilder {
        <LookupInputBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LookupInputBuilder {
    board_id: Option<String>,
    cursor: Option<String>,
    language: Option<String>,
    limit: Option<i64>,
    region_code: Option<String>,
    vanity_name: Option<String>,
}

impl LookupInputBuilder {
    pub fn board_id(mut self, value: impl Into<String>) -> Self {
        self.board_id = Some(value.into());
        self
    }

    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn language(mut self, value: impl Into<String>) -> Self {
        self.language = Some(value.into());
        self
    }

    pub fn limit(mut self, value: i64) -> Self {
        self.limit = Some(value);
        self
    }

    pub fn region_code(mut self, value: impl Into<String>) -> Self {
        self.region_code = Some(value.into());
        self
    }

    pub fn vanity_name(mut self, value: impl Into<String>) -> Self {
        self.vanity_name = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`LookupInput`].
    pub fn build(self) -> Result<LookupInput, BuildError> {
        Ok(LookupInput {
            board_id: self.board_id,
            cursor: self.cursor,
            language: self.language,
            limit: self.limit,
            region_code: self.region_code,
            vanity_name: self.vanity_name,
        })
    }
}
