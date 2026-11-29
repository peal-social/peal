pub use crate::prelude::*;

/// Why a post did not go out on a channel. `contentRejected`: the platform refused its text or format. `mediaRejected`: the platform refused an image or a video. `channelDisconnected`, `channelDisabled`: the channel was disconnected or turned off before it went out. `mediaRemoved`: one of its files was deleted, or is no longer ready, before it went out. `missed`: Peal was down at its time, and it was too late to send when Peal came back. `notPublished`: a member checked an unconfirmed post and found it missing. `rateLimited`: the platform kept limiting Peal until it gave up. `quotaExceeded`: a daily allowance of uploads stayed spent. `tokenExpired`: the platform refused the account's token; reconnect the channel. `unavailable`: the platform could not be reached. `appNotAudited`: the platform takes only some posts from the server's app until it approves it (TikTok takes only private posts, from private accounts). `appBillingLimit`: the platform refuses the server's app until its operator pays for it (X, once the app's credits or spending cap are used up). `planLimit`: the workspace's plan had no room for it when it was due. On a server that bills X's posts to the billing account at X's rates, nothing was sent for `paymentMethodRequired` (no payment method), `paymentFailed` (the last payment failed), `perAccountPricingRequired` (a plan from before per-account pricing) and `xCeilingReached` (the account's monthly ceiling for X); `xThreadCut`: a thread was cut at a later part that could not be billed, its first parts live. `partsNotSent`: some parts are live, and Peal has no post to send the rest under. `repliesNotAllowed`: the platform does not let the server's app post the later parts as replies (X). `forumThreadNameRequired`: the channel is a forum whose posts need a title (Discord). `chatMigrated`: the chat moved to a new id (Telegram); connect it again. `cannotPost`: the app may not post in the chat's channel (Slack). Nothing was sent for `channelDisconnected`, `channelDisabled`, `mediaRemoved`, `missed`, `unavailable`, `appNotAudited`, `appBillingLimit` and `planLimit`. New reasons may be added.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum FailureReason {
    ContentRejected,
    ChannelDisconnected,
    ChannelDisabled,
    MediaRemoved,
    MediaRejected,
    Missed,
    NotPublished,
    RateLimited,
    TokenExpired,
    Unavailable,
    AppNotAudited,
    QuotaExceeded,
    AppBillingLimit,
    PlanLimit,
    PartsNotSent,
    RepliesNotAllowed,
    PaymentMethodRequired,
    XCeilingReached,
    PaymentFailed,
    PerAccountPricingRequired,
    XThreadCut,
    ForumThreadNameRequired,
    ChatMigrated,
    CannotPost,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for FailureReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ContentRejected => serializer.serialize_str("contentRejected"),
            Self::ChannelDisconnected => serializer.serialize_str("channelDisconnected"),
            Self::ChannelDisabled => serializer.serialize_str("channelDisabled"),
            Self::MediaRemoved => serializer.serialize_str("mediaRemoved"),
            Self::MediaRejected => serializer.serialize_str("mediaRejected"),
            Self::Missed => serializer.serialize_str("missed"),
            Self::NotPublished => serializer.serialize_str("notPublished"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::TokenExpired => serializer.serialize_str("tokenExpired"),
            Self::Unavailable => serializer.serialize_str("unavailable"),
            Self::AppNotAudited => serializer.serialize_str("appNotAudited"),
            Self::QuotaExceeded => serializer.serialize_str("quotaExceeded"),
            Self::AppBillingLimit => serializer.serialize_str("appBillingLimit"),
            Self::PlanLimit => serializer.serialize_str("planLimit"),
            Self::PartsNotSent => serializer.serialize_str("partsNotSent"),
            Self::RepliesNotAllowed => serializer.serialize_str("repliesNotAllowed"),
            Self::PaymentMethodRequired => serializer.serialize_str("paymentMethodRequired"),
            Self::XCeilingReached => serializer.serialize_str("xCeilingReached"),
            Self::PaymentFailed => serializer.serialize_str("paymentFailed"),
            Self::PerAccountPricingRequired => {
                serializer.serialize_str("perAccountPricingRequired")
            }
            Self::XThreadCut => serializer.serialize_str("xThreadCut"),
            Self::ForumThreadNameRequired => serializer.serialize_str("forumThreadNameRequired"),
            Self::ChatMigrated => serializer.serialize_str("chatMigrated"),
            Self::CannotPost => serializer.serialize_str("cannotPost"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for FailureReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "contentRejected" => Ok(Self::ContentRejected),
            "channelDisconnected" => Ok(Self::ChannelDisconnected),
            "channelDisabled" => Ok(Self::ChannelDisabled),
            "mediaRemoved" => Ok(Self::MediaRemoved),
            "mediaRejected" => Ok(Self::MediaRejected),
            "missed" => Ok(Self::Missed),
            "notPublished" => Ok(Self::NotPublished),
            "rateLimited" => Ok(Self::RateLimited),
            "tokenExpired" => Ok(Self::TokenExpired),
            "unavailable" => Ok(Self::Unavailable),
            "appNotAudited" => Ok(Self::AppNotAudited),
            "quotaExceeded" => Ok(Self::QuotaExceeded),
            "appBillingLimit" => Ok(Self::AppBillingLimit),
            "planLimit" => Ok(Self::PlanLimit),
            "partsNotSent" => Ok(Self::PartsNotSent),
            "repliesNotAllowed" => Ok(Self::RepliesNotAllowed),
            "paymentMethodRequired" => Ok(Self::PaymentMethodRequired),
            "xCeilingReached" => Ok(Self::XCeilingReached),
            "paymentFailed" => Ok(Self::PaymentFailed),
            "perAccountPricingRequired" => Ok(Self::PerAccountPricingRequired),
            "xThreadCut" => Ok(Self::XThreadCut),
            "forumThreadNameRequired" => Ok(Self::ForumThreadNameRequired),
            "chatMigrated" => Ok(Self::ChatMigrated),
            "cannotPost" => Ok(Self::CannotPost),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for FailureReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ContentRejected => write!(f, "contentRejected"),
            Self::ChannelDisconnected => write!(f, "channelDisconnected"),
            Self::ChannelDisabled => write!(f, "channelDisabled"),
            Self::MediaRemoved => write!(f, "mediaRemoved"),
            Self::MediaRejected => write!(f, "mediaRejected"),
            Self::Missed => write!(f, "missed"),
            Self::NotPublished => write!(f, "notPublished"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::TokenExpired => write!(f, "tokenExpired"),
            Self::Unavailable => write!(f, "unavailable"),
            Self::AppNotAudited => write!(f, "appNotAudited"),
            Self::QuotaExceeded => write!(f, "quotaExceeded"),
            Self::AppBillingLimit => write!(f, "appBillingLimit"),
            Self::PlanLimit => write!(f, "planLimit"),
            Self::PartsNotSent => write!(f, "partsNotSent"),
            Self::RepliesNotAllowed => write!(f, "repliesNotAllowed"),
            Self::PaymentMethodRequired => write!(f, "paymentMethodRequired"),
            Self::XCeilingReached => write!(f, "xCeilingReached"),
            Self::PaymentFailed => write!(f, "paymentFailed"),
            Self::PerAccountPricingRequired => write!(f, "perAccountPricingRequired"),
            Self::XThreadCut => write!(f, "xThreadCut"),
            Self::ForumThreadNameRequired => write!(f, "forumThreadNameRequired"),
            Self::ChatMigrated => write!(f, "chatMigrated"),
            Self::CannotPost => write!(f, "cannotPost"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
