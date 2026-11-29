using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A text's length in one of the units a platform counts in, and its limit.
/// </summary>
[Serializable]
public record TextCount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The text's length, counted in `unit`.
    /// </summary>
    [JsonPropertyName("length")]
    public required int Length { get; set; }

    /// <summary>
    /// The most the platform takes, in the same unit.
    /// </summary>
    [JsonPropertyName("maximum")]
    public required int Maximum { get; set; }

    /// <summary>
    /// What is counted.
    /// </summary>
    [JsonPropertyName("unit")]
    public required TextUnit Unit { get; set; }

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
