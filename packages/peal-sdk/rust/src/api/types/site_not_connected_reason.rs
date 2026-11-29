pub use crate::prelude::*;

/// Why a website was not connected. `notWordPress`: the address leads to no WordPress REST API. `addressNotAllowed`: the website is not reachable over HTTPS on the default port at a public address, so Peal refuses to call it. `credentialsRefused`: the website refused the user name and the application password. `cannotPublish`: the website's user may not publish posts or upload files, which publishing articles needs; on Hashnode, the team's publication lists the member as a contributor. `otherWayIn`: the platform connects another way: a WordPress site by its address, user and application password (`connectSite`), a publishing platform by the member's key (`connectSiteWithKey`). `publicationRequired`: the Hashnode member has several publications; name the one to publish to. `publicationNotFound`: Hashnode has no such publication. `planRequired`: the Hashnode publication is not on Hashnode's Pro plan, which its API needs for every request.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum SiteNotConnectedReason {
    NotWordPress,
    AddressNotAllowed,
    CredentialsRefused,
    CannotPublish,
    OtherWayIn,
    PublicationRequired,
    PublicationNotFound,
    PlanRequired,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for SiteNotConnectedReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::NotWordPress => serializer.serialize_str("notWordPress"),
            Self::AddressNotAllowed => serializer.serialize_str("addressNotAllowed"),
            Self::CredentialsRefused => serializer.serialize_str("credentialsRefused"),
            Self::CannotPublish => serializer.serialize_str("cannotPublish"),
            Self::OtherWayIn => serializer.serialize_str("otherWayIn"),
            Self::PublicationRequired => serializer.serialize_str("publicationRequired"),
            Self::PublicationNotFound => serializer.serialize_str("publicationNotFound"),
            Self::PlanRequired => serializer.serialize_str("planRequired"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for SiteNotConnectedReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "notWordPress" => Ok(Self::NotWordPress),
            "addressNotAllowed" => Ok(Self::AddressNotAllowed),
            "credentialsRefused" => Ok(Self::CredentialsRefused),
            "cannotPublish" => Ok(Self::CannotPublish),
            "otherWayIn" => Ok(Self::OtherWayIn),
            "publicationRequired" => Ok(Self::PublicationRequired),
            "publicationNotFound" => Ok(Self::PublicationNotFound),
            "planRequired" => Ok(Self::PlanRequired),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for SiteNotConnectedReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotWordPress => write!(f, "notWordPress"),
            Self::AddressNotAllowed => write!(f, "addressNotAllowed"),
            Self::CredentialsRefused => write!(f, "credentialsRefused"),
            Self::CannotPublish => write!(f, "cannotPublish"),
            Self::OtherWayIn => write!(f, "otherWayIn"),
            Self::PublicationRequired => write!(f, "publicationRequired"),
            Self::PublicationNotFound => write!(f, "publicationNotFound"),
            Self::PlanRequired => write!(f, "planRequired"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
