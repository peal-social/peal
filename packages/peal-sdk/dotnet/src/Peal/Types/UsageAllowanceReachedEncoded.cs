using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace's billing account used the `allowed` units of `meter` it may use this calendar month (UTC), and used `used`: nothing was counted, nor done. `reason` says the way out: `paymentMethodRequired`, an owner or an admin adds a payment method on the billing page (`billingUrl`), after which what passes the allowance is billed at the rate card's price (the writing assistant on the server's models needs one from the first request); `ceilingReached`, they raise the account's monthly ceiling there; `spendCapReached`, no invoice of the account was paid yet, and what its meters billed since its subscription began would pass the cap until one is, whatever the ceilings: it lifts once the first invoice is paid; `planAllowance`, the workspace's legacy plan includes no more, and moving to per-account pricing there bills what passes it; `paymentFailed`, the subscription's last payment failed: once it goes through (the payment method is updated in the billing page's portal), what passes the allowance is billed again; `notEnabled`, the meter is off for the account. Otherwise it waits for `resetsAt`, the first of next month. Reading, analytics and publishing go on.
/// </summary>
[Serializable]
public record UsageAllowanceReachedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `UsageAllowanceReached`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required UsageAllowanceReachedEncodedTag Tag { get; set; }

    /// <summary>
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    /// </summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    /// <summary>
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// How many units of the meter the account may use this month.
    /// </summary>
    [JsonPropertyName("allowed")]
    public required int Allowed { get; set; }

    /// <summary>
    /// The billing page of the workspace that bills the account, where an owner or an admin adds a payment method or raises a ceiling.
    /// </summary>
    [JsonPropertyName("billingUrl")]
    public required string BillingUrl { get; set; }

    /// <summary>
    /// The meter that refused.
    /// </summary>
    [JsonPropertyName("meter")]
    public required Meter Meter { get; set; }

    /// <summary>
    /// Why the meter refused, which says the way out.
    /// </summary>
    [JsonPropertyName("reason")]
    public required AllowanceReason Reason { get; set; }

    /// <summary>
    /// When the meter counts from zero again: the first of next month, at 00:00 UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("resetsAt")]
    public required DateTime ResetsAt { get; set; }

    /// <summary>
    /// How many units of the meter the account used this month.
    /// </summary>
    [JsonPropertyName("used")]
    public required int Used { get; set; }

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
