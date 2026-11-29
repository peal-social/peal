using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One published post promoted as an ad on one ad account, made through Peal, with what it commits against the account's monthly ceiling.
/// </summary>
[Serializable]
public record Boost : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the ad account the boost spends from.
    /// </summary>
    [JsonPropertyName("accountId")]
    public required string AccountId { get; set; }

    /// <summary>
    /// Who the boost is shown to.
    /// </summary>
    [JsonPropertyName("audience")]
    public required BoostAudience Audience { get; set; }

    /// <summary>
    /// Who benefits from the ad; null when it was not given.
    /// </summary>
    [JsonPropertyName("beneficiary")]
    public string? Beneficiary { get; set; }

    /// <summary>
    /// The boost's budget.
    /// </summary>
    [JsonPropertyName("budget")]
    public required BoostBudget Budget { get; set; }

    /// <summary>
    /// The id of the channel the post is boosted on.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The most the boost can cost, in the account's currency's minor units, counted against the monthly ceiling. It only goes down: once stopped, to what the boost can have cost.
    /// </summary>
    [JsonPropertyName("committed")]
    public required long Committed { get; set; }

    /// <summary>
    /// When the boost was asked for, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The budget's currency, the ad account's: an ISO 4217 code in capitals.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// When the run ends, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("endsAt")]
    public required DateTime EndsAt { get; set; }

    /// <summary>
    /// Why the boost failed; null unless `state` is `failed`.
    /// </summary>
    [JsonPropertyName("failureReason")]
    public BoostFailureReason? FailureReason { get; set; }

    /// <summary>
    /// The boost's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The network's own code for its refusal; null otherwise.
    /// </summary>
    [JsonPropertyName("networkCode")]
    public string? NetworkCode { get; set; }

    /// <summary>
    /// What the boost is for: `engagement`, more people reacting to the post. Others may join it.
    /// </summary>
    [JsonPropertyName("objective")]
    public required BoostObjective Objective { get; set; }

    /// <summary>
    /// Who pays for the ad; null when it was not given.
    /// </summary>
    [JsonPropertyName("payer")]
    public string? Payer { get; set; }

    /// <summary>
    /// Where the ad shows: `facebook` for a Facebook Page's post, `instagram` for an Instagram account's.
    /// </summary>
    [JsonPropertyName("platform")]
    public required BoostPlatform Platform { get; set; }

    /// <summary>
    /// The id of the boosted post.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// When the run starts, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("startsAt")]
    public required DateTime StartsAt { get; set; }

    /// <summary>
    /// Where the boost stands.
    /// </summary>
    [JsonPropertyName("state")]
    public required BoostState State { get; set; }

    /// <summary>
    /// Since when the boost has been in its `state`, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("stateAt")]
    public required DateTime StateAt { get; set; }

    /// <summary>
    /// When the boost last changed, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public required DateTime UpdatedAt { get; set; }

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
