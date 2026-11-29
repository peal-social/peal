using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A campaign of an ad account as last read from its network, made through Peal or not, with what it did over the report's days.
/// </summary>
[Serializable]
public record AdCampaign : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The campaign's budget for each day, in the account's currency's minor units; null when the campaign has no daily budget of its own.
    /// </summary>
    [JsonPropertyName("dailyBudget")]
    public long? DailyBudget { get; set; }

    /// <summary>
    /// When the campaign ends, in UTC (ISO 8601); null when it has no end.
    /// </summary>
    [JsonPropertyName("endsAt")]
    public DateTime? EndsAt { get; set; }

    /// <summary>
    /// The campaign's id at its network, which `listAds` takes as `campaignId`.
    /// </summary>
    [JsonPropertyName("externalId")]
    public required string ExternalId { get; set; }

    /// <summary>
    /// The network's own word for the campaign's kind, where it gives one (Google Ads' channel: `SEARCH`, `PERFORMANCE_MAX`); null on Meta, whose `objective` says it. Older servers leave it out.
    /// </summary>
    [JsonPropertyName("kind")]
    public string? Kind { get; set; }

    /// <summary>
    /// The campaign's name at its network.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What the campaign is for.
    /// </summary>
    [JsonPropertyName("objective")]
    public required CampaignObjective Objective { get; set; }

    /// <summary>
    /// The campaign's status, as its network writes it.
    /// </summary>
    [JsonPropertyName("rawStatus")]
    public required string RawStatus { get; set; }

    /// <summary>
    /// When the campaign starts, in UTC (ISO 8601); null when the network gave no start.
    /// </summary>
    [JsonPropertyName("startsAt")]
    public DateTime? StartsAt { get; set; }

    /// <summary>
    /// Whether the campaign runs, in Peal's words.
    /// </summary>
    [JsonPropertyName("status")]
    public required AdObjectStatus Status { get; set; }

    /// <summary>
    /// When Peal last read the campaign, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("syncedAt")]
    public required DateTime SyncedAt { get; set; }

    /// <summary>
    /// The campaign's budget for its whole run, in the account's currency's minor units; null when the campaign has no total budget of its own.
    /// </summary>
    [JsonPropertyName("totalBudget")]
    public long? TotalBudget { get; set; }

    /// <summary>
    /// What the campaign did over the report's days.
    /// </summary>
    [JsonPropertyName("totals")]
    public required PaidTotals Totals { get; set; }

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
