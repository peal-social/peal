pub use crate::prelude::*;

/// Why Peal keeps nothing of a `deleted` comment, when it is not that its platform no longer shows it. `expired`: the platform lets Peal keep a comment for a limited time without reading it again, and no read found it in that time. A later read that finds it shows it again.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum InboxCommentForgotten {
    #[serde(rename = "expired")]
    Expired,
}
impl fmt::Display for InboxCommentForgotten {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::Expired => "expired",
        };
        write!(f, "{}", s)
    }
}
