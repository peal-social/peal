pub use crate::prelude::*;

/// Why connecting an account did not go through. `platformNotSupported`: this server has no way to connect the platform. `notConfigured`: the server lacks a setting the platform needs, such as the token keyring or the Bluesky client keys. `invalidInstance`: the instance is not the address of a server. `instanceNotAllowed`: the instance is not reachable over HTTPS on a public address, so Peal refuses to call it. `invalidHandle`: the handle or DID names no account. `invalidState`: the connection is unknown, expired, already completed, or was started by someone else; start again. `denied`: the account's owner refused on the platform. `authorizationFailed`: the platform refused to hand over the account. `accountMismatch`: reconnecting signed in to another account than the channel's. `noAccounts`: the sign-in reached no account Peal can post to, such as a Facebook user who manages no Page, or whose Pages have no Instagram professional account linked to them.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ConnectFailureReason {
    PlatformNotSupported,
    NotConfigured,
    InvalidInstance,
    InstanceNotAllowed,
    InvalidHandle,
    InvalidState,
    Denied,
    AuthorizationFailed,
    AccountMismatch,
    NoAccounts,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for ConnectFailureReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::PlatformNotSupported => serializer.serialize_str("platformNotSupported"),
            Self::NotConfigured => serializer.serialize_str("notConfigured"),
            Self::InvalidInstance => serializer.serialize_str("invalidInstance"),
            Self::InstanceNotAllowed => serializer.serialize_str("instanceNotAllowed"),
            Self::InvalidHandle => serializer.serialize_str("invalidHandle"),
            Self::InvalidState => serializer.serialize_str("invalidState"),
            Self::Denied => serializer.serialize_str("denied"),
            Self::AuthorizationFailed => serializer.serialize_str("authorizationFailed"),
            Self::AccountMismatch => serializer.serialize_str("accountMismatch"),
            Self::NoAccounts => serializer.serialize_str("noAccounts"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for ConnectFailureReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "platformNotSupported" => Ok(Self::PlatformNotSupported),
            "notConfigured" => Ok(Self::NotConfigured),
            "invalidInstance" => Ok(Self::InvalidInstance),
            "instanceNotAllowed" => Ok(Self::InstanceNotAllowed),
            "invalidHandle" => Ok(Self::InvalidHandle),
            "invalidState" => Ok(Self::InvalidState),
            "denied" => Ok(Self::Denied),
            "authorizationFailed" => Ok(Self::AuthorizationFailed),
            "accountMismatch" => Ok(Self::AccountMismatch),
            "noAccounts" => Ok(Self::NoAccounts),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for ConnectFailureReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PlatformNotSupported => write!(f, "platformNotSupported"),
            Self::NotConfigured => write!(f, "notConfigured"),
            Self::InvalidInstance => write!(f, "invalidInstance"),
            Self::InstanceNotAllowed => write!(f, "instanceNotAllowed"),
            Self::InvalidHandle => write!(f, "invalidHandle"),
            Self::InvalidState => write!(f, "invalidState"),
            Self::Denied => write!(f, "denied"),
            Self::AuthorizationFailed => write!(f, "authorizationFailed"),
            Self::AccountMismatch => write!(f, "accountMismatch"),
            Self::NoAccounts => write!(f, "noAccounts"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
