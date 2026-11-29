using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A boost as asked for: which published post, on which channel and ad account, for whom, with what budget and over which days. `quoteBoost` checks one, `createBoost` makes it.
/// </summary>
[Serializable]
public record NewBoost : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the ad account to spend from, as `listAccounts` answers it. An owner must have allowed it to spend.
    /// </summary>
    [JsonPropertyName("accountId")]
    public required string AccountId { get; set; }

    /// <summary>
    /// Who the boost is shown to.
    /// </summary>
    [JsonPropertyName("audience")]
    public required BoostAudience Audience { get; set; }

    /// <summary>
    /// Who benefits from the ad, 1 to 512 characters. Required when the audience is in the European Union.
    /// </summary>
    [JsonPropertyName("beneficiary")]
    public string? Beneficiary { get; set; }

    /// <summary>
    /// The boost's budget.
    /// </summary>
    [JsonPropertyName("budget")]
    public required BoostBudget Budget { get; set; }

    /// <summary>
    /// The id of the channel the post is boosted on, one it was published on: a Facebook Page, or an Instagram account connected through its Page.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The budget's currency, an ISO 4217 code in capitals, which must be the ad account's.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// When the run ends, in UTC (ISO 8601). Required: a boost never runs without an end, and runs 90 days at most.
    /// </summary>
    [JsonPropertyName("endsAt")]
    public required DateTime EndsAt { get; set; }

    /// <summary>
    /// Who pays for the ad, 1 to 512 characters. Required when the audience is in the European Union.
    /// </summary>
    [JsonPropertyName("payer")]
    public string? Payer { get; set; }

    /// <summary>
    /// The id of the published post to boost.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// What the ad is about. Only `none` is taken.
    /// </summary>
    [JsonPropertyName("specialAdCategory")]
    public required SpecialAdCategory SpecialAdCategory { get; set; }

    /// <summary>
    /// When the run starts, in UTC (ISO 8601), at most 30 days ahead; now when left out.
    /// </summary>
    [JsonPropertyName("startsAt")]
    public DateTime? StartsAt { get; set; }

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
