using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The range before, of the same length, which the trend compares with.
/// </summary>
[Serializable]
public record AnalyticsDashboardPrevious : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The first day of the range before.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The last day of the range before, included.
    /// </summary>
    [JsonPropertyName("to")]
    public required DateOnly To { get; set; }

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
