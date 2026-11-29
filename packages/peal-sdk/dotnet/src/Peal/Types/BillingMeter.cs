using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A meter of the billing account this calendar month (UTC), across its workspaces. Without a payment method, the meter pauses at its allowance until `resetsAt`.
/// </summary>
[Serializable]
public record BillingMeter : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The units the month includes.
    /// </summary>
    [JsonPropertyName("allowance")]
    public required int Allowance { get; set; }

    /// <summary>
    /// The units past the allowance billed this month: none without a payment method, which never passes it. Null for a workspace that does not bill the account, which reads no money of it.
    /// </summary>
    [JsonPropertyName("billable")]
    public int? Billable { get; set; }

    /// <summary>
    /// The most the account spends past the allowance a month, for a meter whose group has a ceiling. Null for none, and for a workspace that does not bill the account.
    /// </summary>
    [JsonPropertyName("ceiling")]
    public Money? Ceiling { get; set; }

    /// <summary>
    /// What `billable` costs so far, excluding tax. Null for a workspace that does not bill the account.
    /// </summary>
    [JsonPropertyName("estimate")]
    public Money? Estimate { get; set; }

    /// <summary>
    /// The group whose ceiling bounds the meter. Null for none.
    /// </summary>
    [JsonPropertyName("group")]
    public SpendGroup? Group { get; set; }

    /// <summary>
    /// The meter.
    /// </summary>
    [JsonPropertyName("meter")]
    public required Meter Meter { get; set; }

    /// <summary>
    /// The most units the account may use this month. Null for no end.
    /// </summary>
    [JsonPropertyName("most")]
    public int? Most { get; set; }

    /// <summary>
    /// What units past the allowance cost: `cents` for every `per`.
    /// </summary>
    [JsonPropertyName("price")]
    public required UnitPrice Price { get; set; }

    /// <summary>
    /// Whether the allowance and the price are decided. When false they are placeholders, shown as coming.
    /// </summary>
    [JsonPropertyName("priceConfirmed")]
    public required bool PriceConfirmed { get; set; }

    /// <summary>
    /// When the meter counts from zero: the first of next month, 00:00 UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("resetsAt")]
    public required DateTime ResetsAt { get; set; }

    /// <summary>
    /// The units used this month.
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
