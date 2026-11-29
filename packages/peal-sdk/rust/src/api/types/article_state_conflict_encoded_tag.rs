pub use crate::prelude::*;

/// The kind of object, always `ArticleStateConflict`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum ArticleStateConflictEncodedTag {
    ArticleStateConflict,
}
impl fmt::Display for ArticleStateConflictEncodedTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::ArticleStateConflict => "ArticleStateConflict",
        };
        write!(f, "{}", s)
    }
}
