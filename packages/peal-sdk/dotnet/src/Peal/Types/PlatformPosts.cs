using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How many posts went out on one platform.
/// </summary>
[Serializable]
public record PlatformPosts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// How many posts went out on it.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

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
