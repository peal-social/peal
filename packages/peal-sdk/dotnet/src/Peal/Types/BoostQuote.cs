using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a boost as asked would commit at most, and the room the ad account has for it, in the account's currency's minor units. Nothing is reserved.
/// </summary>
[Serializable]
public record BoostQuote : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the account's own spending cap leaves after its boosts, in minor units; null when it has no cap.
    /// </summary>
    [JsonPropertyName("capRoom")]
    public long? CapRoom { get; set; }

    /// <summary>
    /// The account's monthly ceiling, in minor units.
    /// </summary>
    [JsonPropertyName("ceiling")]
    public required long Ceiling { get; set; }

    /// <summary>
    /// The most the boost can cost, in minor units: what is counted against the ceiling.
    /// </summary>
    [JsonPropertyName("commitment")]
    public required long Commitment { get; set; }

    /// <summary>
    /// What the account's other boosts commit in the fullest calendar month the run touches, in minor units.
    /// </summary>
    [JsonPropertyName("committed")]
    public required long Committed { get; set; }

    /// <summary>
    /// The currency of every amount here, the ad account's: an ISO 4217 code in capitals.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// How many calendar days of the account's time zone the run touches.
    /// </summary>
    [JsonPropertyName("days")]
    public required int Days { get; set; }

    /// <summary>
    /// When the run would end, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("endsAt")]
    public required DateTime EndsAt { get; set; }

    /// <summary>
    /// How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
    /// </summary>
    [JsonPropertyName("minorUnitDigits")]
    public required double MinorUnitDigits { get; set; }

    /// <summary>
    /// When the run would start, in UTC (ISO 8601): now when the request left it out.
    /// </summary>
    [JsonPropertyName("startsAt")]
    public required DateTime StartsAt { get; set; }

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
