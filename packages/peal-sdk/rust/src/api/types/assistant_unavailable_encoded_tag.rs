pub use crate::prelude::*;

/// The kind of object, always `AssistantUnavailable`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum AssistantUnavailableEncodedTag {
    AssistantUnavailable,
}
impl fmt::Display for AssistantUnavailableEncodedTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::AssistantUnavailable => "AssistantUnavailable",
        };
        write!(f, "{}", s)
    }
}
