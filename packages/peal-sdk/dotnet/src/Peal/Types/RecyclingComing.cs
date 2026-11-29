using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post a recycling rule will make, and the variant it will say.
/// </summary>
[Serializable]
public record RecyclingComing : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the post is due, in UTC (ISO 8601). On a queue, it takes the queue's first free slot from then.
    /// </summary>
    [JsonPropertyName("at")]
    public required DateTime At { get; set; }

    /// <summary>
    /// Its place among the rule's posts, from 1 for the source.
    /// </summary>
    [JsonPropertyName("occurrence")]
    public required int Occurrence { get; set; }

    /// <summary>
    /// The place of the variant it will say, from 1; null for the source's own text.
    /// </summary>
    [JsonPropertyName("variant")]
    public int? Variant { get; set; }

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
