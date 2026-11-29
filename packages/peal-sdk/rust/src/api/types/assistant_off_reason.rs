pub use crate::prelude::*;

/// Why the assistant does not write, or make images, for the workspace when the server could. `paymentMethod`: the billing account has no payment method, which the server's models need on a server that bills (a provider of the workspace's own needs none).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum AssistantOffReason {
    #[serde(rename = "paymentMethod")]
    PaymentMethod,
}
impl fmt::Display for AssistantOffReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::PaymentMethod => "paymentMethod",
        };
        write!(f, "{}", s)
    }
}
