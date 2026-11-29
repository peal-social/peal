using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The UTC days clicks were counted over, both included.
/// </summary>
[Serializable]
public record ShortLinkPeriod : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The first UTC day clicks were counted on.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The last UTC day clicks were counted on, included.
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
