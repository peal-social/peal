using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A feed just added, and how many items it already held.
/// </summary>
[Serializable]
public record CreatedFeed : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The feed just added.
    /// </summary>
    [JsonPropertyName("feed")]
    public required Feed Feed { get; set; }

    /// <summary>
    /// How many items the feed held when it was added. Peal records them as seen and never makes posts from them.
    /// </summary>
    [JsonPropertyName("seen")]
    public required int Seen { get; set; }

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
