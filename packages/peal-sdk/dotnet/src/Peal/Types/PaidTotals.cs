using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What some ads did over some days, as their network counted them.
/// </summary>
[Serializable]
public record PaidTotals : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Clicks on the ads, as the network counts them.
    /// </summary>
    [JsonPropertyName("clicks")]
    public required long Clicks { get; set; }

    /// <summary>
    /// How many times the ads were shown.
    /// </summary>
    [JsonPropertyName("impressions")]
    public required long Impressions { get; set; }

    /// <summary>
    /// The sum of each day's reach, the people who saw the ads that day: someone seen on several days counts on each. 0 where the account's `capabilities.reach` is false.
    /// </summary>
    [JsonPropertyName("reach")]
    public required long Reach { get; set; }

    /// <summary>
    /// Reactions, comments and shares the network counts on the promoted post. Null when it reported none, which is not zero, and where the account's `capabilities.results` is false.
    /// </summary>
    [JsonPropertyName("results")]
    public long? Results { get; set; }

    /// <summary>
    /// What the ads spent, in the ad account's currency's minor units.
    /// </summary>
    [JsonPropertyName("spend")]
    public required long Spend { get; set; }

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
