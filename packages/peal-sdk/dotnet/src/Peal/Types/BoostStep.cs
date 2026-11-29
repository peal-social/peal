using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A request Peal sent the ad network for a boost, from the boost's journal.
/// </summary>
[Serializable]
public record BoostStep : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the request ended, in UTC (ISO 8601); null while it is in flight.
    /// </summary>
    [JsonPropertyName("finishedAt")]
    public DateTime? FinishedAt { get; set; }

    /// <summary>
    /// The network's own code for its refusal; null otherwise.
    /// </summary>
    [JsonPropertyName("networkCode")]
    public string? NetworkCode { get; set; }

    /// <summary>
    /// How the request ended; null while it is in flight.
    /// </summary>
    [JsonPropertyName("outcome")]
    public BoostStepOutcome? Outcome { get; set; }

    /// <summary>
    /// When Peal sent the request, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("startedAt")]
    public required DateTime StartedAt { get; set; }

    /// <summary>
    /// What the request did: make the campaign, its ad set or its ad, each paused (`createCampaign`, `createAdSet`, `createAd`); turn the ad, the ad set or the campaign on (`activateAd`, `activateAdSet`, `activateCampaign`, the one request that spends); or `pause` or `resume` the boost.
    /// </summary>
    [JsonPropertyName("step")]
    public required BoostStepStep Step { get; set; }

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
