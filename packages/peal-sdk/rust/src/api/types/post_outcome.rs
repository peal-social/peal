pub use crate::prelude::*;

/// How a post ended across its channels, once it finished. `published`: every channel has it whole. `partiallyPublished`: some channels have it, or a channel has some of its parts only. `unconfirmed`: a channel may have it live, and someone must check (`posts.confirm`). `failed`: no channel published it. `cancelled`: every channel was cancelled before it went out.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PostOutcome {
    Published,
    PartiallyPublished,
    Unconfirmed,
    Failed,
    Cancelled,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for PostOutcome {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Published => serializer.serialize_str("published"),
            Self::PartiallyPublished => serializer.serialize_str("partiallyPublished"),
            Self::Unconfirmed => serializer.serialize_str("unconfirmed"),
            Self::Failed => serializer.serialize_str("failed"),
            Self::Cancelled => serializer.serialize_str("cancelled"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for PostOutcome {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "published" => Ok(Self::Published),
            "partiallyPublished" => Ok(Self::PartiallyPublished),
            "unconfirmed" => Ok(Self::Unconfirmed),
            "failed" => Ok(Self::Failed),
            "cancelled" => Ok(Self::Cancelled),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for PostOutcome {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Published => write!(f, "published"),
            Self::PartiallyPublished => write!(f, "partiallyPublished"),
            Self::Unconfirmed => write!(f, "unconfirmed"),
            Self::Failed => write!(f, "failed"),
            Self::Cancelled => write!(f, "cancelled"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
