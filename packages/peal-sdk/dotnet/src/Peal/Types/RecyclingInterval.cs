using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How long a recycling rule waits from one post to the next. Each post is due at the same wall-clock time as the source, in its time zone; a month shorter than the source's day takes its last day.
/// </summary>
[Serializable]
public record RecyclingInterval : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many units the interval lasts: from 1 to 365 days, 52 weeks or 12 months.
    /// </summary>
    [JsonPropertyName("count")]
    public required int Count { get; set; }

    /// <summary>
    /// What the interval counts in.
    /// </summary>
    [JsonPropertyName("unit")]
    public required RecyclingUnit Unit { get; set; }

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
