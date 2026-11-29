using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A limit on a post's text: at most `maximum`, counted in `unit`.
/// </summary>
[Serializable]
public record TextLimit : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The most the text may hold, counted in `unit`.
    /// </summary>
    [JsonPropertyName("maximum")]
    public required int Maximum { get; set; }

    /// <summary>
    /// What `maximum` counts.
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
