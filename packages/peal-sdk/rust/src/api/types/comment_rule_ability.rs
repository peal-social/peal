pub use crate::prelude::*;

/// Whether a channel can carry a rule's reply. `available`: it can. `noApi`: the platform has no comments Peal reads. `notAllowed`: the platform's rules forbid an app to answer by itself (Bluesky, X, LinkedIn, YouTube). `unsupported`: this server does not read the platform's comments. `reconnect`: the channel must be connected again. `textTooLong`: the reply is longer than the platform takes.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum CommentRuleAbility {
    Available,
    NoApi,
    NotAllowed,
    Unsupported,
    Reconnect,
    TextTooLong,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for CommentRuleAbility {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Available => serializer.serialize_str("available"),
            Self::NoApi => serializer.serialize_str("noApi"),
            Self::NotAllowed => serializer.serialize_str("notAllowed"),
            Self::Unsupported => serializer.serialize_str("unsupported"),
            Self::Reconnect => serializer.serialize_str("reconnect"),
            Self::TextTooLong => serializer.serialize_str("textTooLong"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for CommentRuleAbility {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "available" => Ok(Self::Available),
            "noApi" => Ok(Self::NoApi),
            "notAllowed" => Ok(Self::NotAllowed),
            "unsupported" => Ok(Self::Unsupported),
            "reconnect" => Ok(Self::Reconnect),
            "textTooLong" => Ok(Self::TextTooLong),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for CommentRuleAbility {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Available => write!(f, "available"),
            Self::NoApi => write!(f, "noApi"),
            Self::NotAllowed => write!(f, "notAllowed"),
            Self::Unsupported => write!(f, "unsupported"),
            Self::Reconnect => write!(f, "reconnect"),
            Self::TextTooLong => write!(f, "textTooLong"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
