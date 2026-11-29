pub use crate::prelude::*;

/// `notPublished`: the post is not published on that channel, or the channel was disconnected since. `platform`: Peal boosts posts on Facebook Pages and Instagram only. `connection`: the Instagram account was connected through Instagram Login, which cannot run ads.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PostNotPromotableEncodedReason {
    NotPublished,
    Platform,
    Connection,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for PostNotPromotableEncodedReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::NotPublished => serializer.serialize_str("notPublished"),
            Self::Platform => serializer.serialize_str("platform"),
            Self::Connection => serializer.serialize_str("connection"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for PostNotPromotableEncodedReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "notPublished" => Ok(Self::NotPublished),
            "platform" => Ok(Self::Platform),
            "connection" => Ok(Self::Connection),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for PostNotPromotableEncodedReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotPublished => write!(f, "notPublished"),
            Self::Platform => write!(f, "platform"),
            Self::Connection => write!(f, "connection"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
