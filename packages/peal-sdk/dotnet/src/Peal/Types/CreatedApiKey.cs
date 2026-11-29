using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A new API key, with its secret, which is shown this once.
/// </summary>
[Serializable]
public record CreatedApiKey : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The key, as listed.
    /// </summary>
    [JsonPropertyName("apiKey")]
    public required ApiKey ApiKey { get; set; }

    /// <summary>
    /// The secret, shown this once: send it as `Authorization: Bearer &lt;key&gt;`.
    /// </summary>
    [JsonPropertyName("key")]
    public required string Key { get; set; }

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
