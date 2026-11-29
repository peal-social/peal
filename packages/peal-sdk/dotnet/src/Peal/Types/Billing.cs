using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A workspace's billing. On a server that bills, a workspace is on the free tier (`free`, no payment method) or on per-account pricing (`payAsYouGo`: each account past the free ones and each use past its allowance billed monthly at the rate card's prices); a subscription to a plan priced by tiers of channels keeps its plan until it ends. A workspace whose billing account another of its workspaces bills shares that account's plan and reads its pool and limits, but none of its money or contract. `account.billingWorkspaceId` names the workspace that bills.
/// </summary>
[Serializable]
public record Billing : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The billing account the workspace is on, on a server that does not bill too. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("account")]
    public BillingAccount? Account { get; set; }

    /// <summary>
    /// The billing account's connected accounts this month, and their cost.
    /// </summary>
    [JsonPropertyName("accounts")]
    public required BillingAccountsUsage Accounts { get; set; }

    /// <summary>
    /// What the plan allows the billing account. Every allowance is null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("allowances")]
    public required PlanAllowances Allowances { get; set; }

    /// <summary>
    /// The currency of the prices of the plans priced by tiers of channels. Per-account pricing is in US dollars.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// Whether the server bills. When false, nothing is limited.
    /// </summary>
    [JsonPropertyName("enabled")]
    public required bool Enabled { get; set; }

    /// <summary>
    /// What the month so far costs, excluding tax, from the server's own counts and the rate card (the connected accounts and the meters). The invoice is the one that counts. Null on a server that does not bill, and for a workspace that does not bill its account.
    /// </summary>
    [JsonPropertyName("estimate")]
    public Money? Estimate { get; set; }

    /// <summary>
    /// The billing account's meters this month, on a server that bills. Null elsewhere, where nothing is metered.
    /// </summary>
    [JsonPropertyName("meters")]
    public IEnumerable<BillingMeter>? Meters { get; set; }

    /// <summary>
    /// Whether the last payment of the billing account's per-account subscription failed: past due while Stripe retries (it still entitles), or unpaid once Stripe gave up (it no longer entitles). The payment method is updated in the customer portal. Told to the workspace that bills the account only, false elsewhere; older servers leave it out.
    /// </summary>
    [JsonPropertyName("paymentFailed")]
    public bool? PaymentFailed { get; set; }

    /// <summary>
    /// Whether the billing account pays with a payment method: its per-account subscription is active or past due.
    /// </summary>
    [JsonPropertyName("paymentMethod")]
    public required bool PaymentMethod { get; set; }

    /// <summary>
    /// The workspace's plan. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("plan")]
    public Plan? Plan { get; set; }

    /// <summary>
    /// The plans a workspace can be on, from the smallest, with what each allows the billing account. Empty on a server that does not bill.
    /// </summary>
    [JsonPropertyName("plans")]
    public IEnumerable<PlanOffer> Plans { get; set; } = new List<PlanOffer>();

    /// <summary>
    /// Per-account pricing's rates. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("rateCard")]
    public RateCard? RateCard { get; set; }

    /// <summary>
    /// The subscription that buys the workspace its plan. Null without one, on a server that does not bill, and for a workspace that does not bill its account.
    /// </summary>
    [JsonPropertyName("subscription")]
    public BillingSubscription? Subscription { get; set; }

    /// <summary>
    /// The trial the workspace could start. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("trial")]
    public TrialOffer? Trial { get; set; }

    /// <summary>
    /// What the payment provider's next invoice of the subscription takes, tax included, when it can say. Null otherwise.
    /// </summary>
    [JsonPropertyName("upcomingInvoice")]
    public Money? UpcomingInvoice { get; set; }

    /// <summary>
    /// How much of each limit the workspace uses now.
    /// </summary>
    [JsonPropertyName("usage")]
    public required Usage Usage { get; set; }

    /// <summary>
    /// The VAT rate, in percent, that prices are shown with first.
    /// </summary>
    [JsonPropertyName("vatRate")]
    public required int VatRate { get; set; }

    /// <summary>
    /// Until when a consumer may withdraw from the subscription, in UTC (ISO 8601). Null otherwise.
    /// </summary>
    [JsonPropertyName("withdrawableUntil")]
    public DateTime? WithdrawableUntil { get; set; }

    /// <summary>
    /// The workspace's use of X's API, passed through at X's rates. Null on a server that does not bill, where X's reads are the operator's switch. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("x")]
    public XUsage? X { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
