pub use crate::prelude::*;

/// Who may reply to a Bluesky thread: `everyone`, `nobody`, or those its `reply…` options name (`limited`).
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum BlueskyReplies {
    Everyone,
    Nobody,
    Limited,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for BlueskyReplies {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Everyone => serializer.serialize_str("everyone"),
            Self::Nobody => serializer.serialize_str("nobody"),
            Self::Limited => serializer.serialize_str("limited"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for BlueskyReplies {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "everyone" => Ok(Self::Everyone),
            "nobody" => Ok(Self::Nobody),
            "limited" => Ok(Self::Limited),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for BlueskyReplies {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Everyone => write!(f, "everyone"),
            Self::Nobody => write!(f, "nobody"),
            Self::Limited => write!(f, "limited"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
