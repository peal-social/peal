using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An ad account connected to the workspace, with what Peal last read of it and whether it may spend through Peal. Its amounts are in its currency's minor units.
/// </summary>
[Serializable]
public record AdAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether Peal's reads of the account work through its sign-in.
    /// </summary>
    [JsonPropertyName("access")]
    public required AdAccess Access { get; set; }

    /// <summary>
    /// What the account spent against its own spending cap, in its currency's minor units, as last read; null where the network gives none (Google Ads).
    /// </summary>
    [JsonPropertyName("amountSpent")]
    public long? AmountSpent { get; set; }

    /// <summary>
    /// What Peal reads and does on the account, as its network allows. Older servers leave it out: they knew only Meta, which allows all of it.
    /// </summary>
    [JsonPropertyName("capabilities")]
    public AdAccountCapabilities? Capabilities { get; set; }

    /// <summary>
    /// When the account was connected to the workspace, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("connectedAt")]
    public required DateTime ConnectedAt { get; set; }

    /// <summary>
    /// The id of the sign-in the account is read through, as `listConnections` answers it.
    /// </summary>
    [JsonPropertyName("connectionId")]
    public required string ConnectionId { get; set; }

    /// <summary>
    /// The account's currency, an ISO 4217 code in capitals. Every amount of the account is in it.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// The account's id at its network.
    /// </summary>
    [JsonPropertyName("externalId")]
    public required string ExternalId { get; set; }

    /// <summary>
    /// The ad account's id in Peal.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
    /// </summary>
    [JsonPropertyName("minorUnitDigits")]
    public required double MinorUnitDigits { get; set; }

    /// <summary>
    /// The most the account's boosts made through Peal may commit in one calendar month of its time zone, in its currency's minor units; null while spending is off.
    /// </summary>
    [JsonPropertyName("monthlyCeiling")]
    public long? MonthlyCeiling { get; set; }

    /// <summary>
    /// The account's name at its network.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The account's ad network.
    /// </summary>
    [JsonPropertyName("network")]
    public required AdNetwork Network { get; set; }

    /// <summary>
    /// On a server that bills, once the billing account used the managed ads its month allows: until when the account's new ads are not tracked, the first of next month in UTC (ISO 8601). Their numbers are not read; ads already counted, and those of boosts made through Peal, keep updating. Null while new ads are tracked. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("newAdsUntrackedUntil")]
    public DateTime? NewAdsUntrackedUntil { get; set; }

    /// <summary>
    /// On Google Ads, the id of the manager account the account is read through, in digits; null when it is reached directly, and on Meta. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("reachedThrough")]
    public string? ReachedThrough { get; set; }

    /// <summary>
    /// The account's own spending cap at its network, in its currency's minor units; null when it has none.
    /// </summary>
    [JsonPropertyName("spendCap")]
    public long? SpendCap { get; set; }

    /// <summary>
    /// Whether an owner allowed the account to spend through Peal (`setSpending`).
    /// </summary>
    [JsonPropertyName("spendingEnabled")]
    public required bool SpendingEnabled { get; set; }

    /// <summary>
    /// Where the account stands at its network.
    /// </summary>
    [JsonPropertyName("status")]
    public required AdAccountStatus Status { get; set; }

    /// <summary>
    /// When the account's campaigns and numbers were last read whole, in UTC (ISO 8601): every hour on Meta, every six hours on Google Ads. Null until the first whole read.
    /// </summary>
    [JsonPropertyName("syncedAt")]
    public DateTime? SyncedAt { get; set; }

    /// <summary>
    /// The account's time zone, an IANA name such as Europe/Paris. Its calendar days, weeks and months run in it.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    /// <summary>
    /// Since when no way reaches the account at its network, in UTC (ISO 8601): the manager it was read through no longer holds it, and the sign-in reaches it no other way. Its reads are put off, and what was read of it is kept. Null while it is read. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("unreachableSince")]
    public DateTime? UnreachableSince { get; set; }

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
