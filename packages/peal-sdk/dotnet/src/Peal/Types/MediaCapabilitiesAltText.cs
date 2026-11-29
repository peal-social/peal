using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What the platform takes of each file's alt text.
/// </summary>
[Serializable]
public record MediaCapabilitiesAltText : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The longest alt text of one image or video, in code points.
    /// </summary>
    [JsonPropertyName("maxLength")]
    public required int MaxLength { get; set; }

    /// <summary>
    /// Whether the platform shows the alt text. Null when Peal does not know.
    /// </summary>
    [JsonPropertyName("shown")]
    public bool? Shown { get; set; }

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
