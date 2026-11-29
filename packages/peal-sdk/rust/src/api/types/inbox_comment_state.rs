pub use crate::prelude::*;

/// Where a comment stands. `new`: nobody answered it. `answered`: by a reply from Peal or on the platform, or because a member said it needs none. `hidden`: the account hid it on the platform. `deleted`: the platform no longer shows it, and Peal keeps neither its text nor its author.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxCommentState {
    New,
    Answered,
    Hidden,
    Deleted,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxCommentState {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::New => serializer.serialize_str("new"),
            Self::Answered => serializer.serialize_str("answered"),
            Self::Hidden => serializer.serialize_str("hidden"),
            Self::Deleted => serializer.serialize_str("deleted"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxCommentState {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "new" => Ok(Self::New),
            "answered" => Ok(Self::Answered),
            "hidden" => Ok(Self::Hidden),
            "deleted" => Ok(Self::Deleted),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxCommentState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::New => write!(f, "new"),
            Self::Answered => write!(f, "answered"),
            Self::Hidden => write!(f, "hidden"),
            Self::Deleted => write!(f, "deleted"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
