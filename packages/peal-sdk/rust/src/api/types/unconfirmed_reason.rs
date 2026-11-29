pub use crate::prelude::*;

/// Why Peal cannot tell whether an unconfirmed post went out. `noResponse`: no answer came. `unreadableResponse`: the answer could not be read. `interrupted`: the server stopped during the call. `adapterFailure`: Peal's own code failed during it. `stillProcessing`: the platform took the post and was still processing it when Peal stopped checking. `searchRefused`: the site refused Peal's search for a post an earlier call may have made (an article). `severalOnSite`: the site holds more than one post the call may have made, which no one can tell apart.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum UnconfirmedReason {
    NoResponse,
    UnreadableResponse,
    Interrupted,
    AdapterFailure,
    StillProcessing,
    SearchRefused,
    SeveralOnSite,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for UnconfirmedReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::NoResponse => serializer.serialize_str("noResponse"),
            Self::UnreadableResponse => serializer.serialize_str("unreadableResponse"),
            Self::Interrupted => serializer.serialize_str("interrupted"),
            Self::AdapterFailure => serializer.serialize_str("adapterFailure"),
            Self::StillProcessing => serializer.serialize_str("stillProcessing"),
            Self::SearchRefused => serializer.serialize_str("searchRefused"),
            Self::SeveralOnSite => serializer.serialize_str("severalOnSite"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for UnconfirmedReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "noResponse" => Ok(Self::NoResponse),
            "unreadableResponse" => Ok(Self::UnreadableResponse),
            "interrupted" => Ok(Self::Interrupted),
            "adapterFailure" => Ok(Self::AdapterFailure),
            "stillProcessing" => Ok(Self::StillProcessing),
            "searchRefused" => Ok(Self::SearchRefused),
            "severalOnSite" => Ok(Self::SeveralOnSite),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for UnconfirmedReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoResponse => write!(f, "noResponse"),
            Self::UnreadableResponse => write!(f, "unreadableResponse"),
            Self::Interrupted => write!(f, "interrupted"),
            Self::AdapterFailure => write!(f, "adapterFailure"),
            Self::StillProcessing => write!(f, "stillProcessing"),
            Self::SearchRefused => write!(f, "searchRefused"),
            Self::SeveralOnSite => write!(f, "severalOnSite"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
