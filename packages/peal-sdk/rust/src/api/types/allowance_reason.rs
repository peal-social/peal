pub use crate::prelude::*;

/// Why a meter refused. `paymentMethodRequired`: the billing account has no payment method and used what its month includes without one (none at all of the writing assistant on the server's models). `ceilingReached`: it pays, and the units would pass the monthly ceiling it set (the writing assistant's, and X's). `spendCapReached`: it pays but has paid no invoice yet, and what its meters billed and is unpaid would pass the cap until then, whatever its ceilings. `planAllowance`: its legacy plan includes no more (per-account pricing bills past the allowance). `paymentFailed`: its payment is failing, so nothing past the allowance until it goes through. `notEnabled`: the meter is not turned on for it.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum AllowanceReason {
    PaymentMethodRequired,
    CeilingReached,
    NotEnabled,
    PlanAllowance,
    PaymentFailed,
    SpendCapReached,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for AllowanceReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::PaymentMethodRequired => serializer.serialize_str("paymentMethodRequired"),
            Self::CeilingReached => serializer.serialize_str("ceilingReached"),
            Self::NotEnabled => serializer.serialize_str("notEnabled"),
            Self::PlanAllowance => serializer.serialize_str("planAllowance"),
            Self::PaymentFailed => serializer.serialize_str("paymentFailed"),
            Self::SpendCapReached => serializer.serialize_str("spendCapReached"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for AllowanceReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "paymentMethodRequired" => Ok(Self::PaymentMethodRequired),
            "ceilingReached" => Ok(Self::CeilingReached),
            "notEnabled" => Ok(Self::NotEnabled),
            "planAllowance" => Ok(Self::PlanAllowance),
            "paymentFailed" => Ok(Self::PaymentFailed),
            "spendCapReached" => Ok(Self::SpendCapReached),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for AllowanceReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PaymentMethodRequired => write!(f, "paymentMethodRequired"),
            Self::CeilingReached => write!(f, "ceilingReached"),
            Self::NotEnabled => write!(f, "notEnabled"),
            Self::PlanAllowance => write!(f, "planAllowance"),
            Self::PaymentFailed => write!(f, "paymentFailed"),
            Self::SpendCapReached => write!(f, "spendCapReached"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
