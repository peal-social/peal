pub use crate::prelude::*;

/// Why Peal will not deliver to an address. `malformed`: it is not a URL. `notHttps`: it is not HTTPS, or names another port than 443. `credentials`: it holds a user name or a password. `tooLong`: it is longer than 2048 characters. `notPublic`: its host is, or resolves to, an address that is not public (loopback, private, link-local and the like). `unknownHost`: its host name does not resolve. `ownServer`: it is this Peal server's own address (`PUBLIC_URL`); Peal never delivers to itself, so no event makes another.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum WebhookUrlRefusal {
    Malformed,
    NotHttps,
    Credentials,
    TooLong,
    NotPublic,
    UnknownHost,
    OwnServer,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for WebhookUrlRefusal {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Malformed => serializer.serialize_str("malformed"),
            Self::NotHttps => serializer.serialize_str("notHttps"),
            Self::Credentials => serializer.serialize_str("credentials"),
            Self::TooLong => serializer.serialize_str("tooLong"),
            Self::NotPublic => serializer.serialize_str("notPublic"),
            Self::UnknownHost => serializer.serialize_str("unknownHost"),
            Self::OwnServer => serializer.serialize_str("ownServer"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for WebhookUrlRefusal {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "malformed" => Ok(Self::Malformed),
            "notHttps" => Ok(Self::NotHttps),
            "credentials" => Ok(Self::Credentials),
            "tooLong" => Ok(Self::TooLong),
            "notPublic" => Ok(Self::NotPublic),
            "unknownHost" => Ok(Self::UnknownHost),
            "ownServer" => Ok(Self::OwnServer),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for WebhookUrlRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed => write!(f, "malformed"),
            Self::NotHttps => write!(f, "notHttps"),
            Self::Credentials => write!(f, "credentials"),
            Self::TooLong => write!(f, "tooLong"),
            Self::NotPublic => write!(f, "notPublic"),
            Self::UnknownHost => write!(f, "unknownHost"),
            Self::OwnServer => write!(f, "ownServer"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
