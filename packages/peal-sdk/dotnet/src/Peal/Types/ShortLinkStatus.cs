using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Whether this server shortens links, and what the workspace chose for its new posts.
/// </summary>
[Serializable]
public record ShortLinkStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the server has short links: off unless its operator set where they live.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// What every short address starts with; null when short links are not available.
    /// </summary>
    [JsonPropertyName("base")]
    public string? Base { get; set; }

    /// <summary>
    /// Whether new posts ask for short links unless they say not, whatever makes them: a post that leaves `shortenLinks` out takes it when it is made. On a server without short links, nothing is shortened whatever it says.
    /// </summary>
    [JsonPropertyName("byDefault")]
    public required bool ByDefault { get; set; }

    /// <summary>
    /// How long a short address is, in UTF-16 code units: only a link longer than this is replaced. Null when short links are not available.
    /// </summary>
    [JsonPropertyName("shortLength")]
    public int? ShortLength { get; set; }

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
