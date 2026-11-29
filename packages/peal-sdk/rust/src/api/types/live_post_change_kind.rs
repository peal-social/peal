pub use crate::prelude::*;

/// What a change of a live post does. `unpublish`: deletes it from the platform. `edit`: replaces the text of one of its parts. More kinds may be added.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum LivePostChangeKind {
    Unpublish,
    Edit,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for LivePostChangeKind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Unpublish => serializer.serialize_str("unpublish"),
            Self::Edit => serializer.serialize_str("edit"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for LivePostChangeKind {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "unpublish" => Ok(Self::Unpublish),
            "edit" => Ok(Self::Edit),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for LivePostChangeKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unpublish => write!(f, "unpublish"),
            Self::Edit => write!(f, "edit"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
