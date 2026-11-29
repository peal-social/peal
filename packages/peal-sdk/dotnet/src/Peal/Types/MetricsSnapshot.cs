using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post's counts as read at one moment.
/// </summary>
[Serializable]
public record MetricsSnapshot : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the counts were read, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("collectedAt")]
    public required DateTime CollectedAt { get; set; }

    /// <summary>
    /// The counts as read then.
    /// </summary>
    [JsonPropertyName("metrics")]
    public required PostMetrics Metrics { get; set; }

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
