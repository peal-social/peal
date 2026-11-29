pub use crate::prelude::*;

/// Who sees a Mastodon post. `public`: everyone, on the public timelines. `unlisted`: everyone, off the public timelines. `private`: the account's followers. A private mention (`direct`) is not offered.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum MastodonVisibility {
    Public,
    Unlisted,
    Private,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for MastodonVisibility {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Public => serializer.serialize_str("public"),
            Self::Unlisted => serializer.serialize_str("unlisted"),
            Self::Private => serializer.serialize_str("private"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for MastodonVisibility {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "public" => Ok(Self::Public),
            "unlisted" => Ok(Self::Unlisted),
            "private" => Ok(Self::Private),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for MastodonVisibility {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Public => write!(f, "public"),
            Self::Unlisted => write!(f, "unlisted"),
            Self::Private => write!(f, "private"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
