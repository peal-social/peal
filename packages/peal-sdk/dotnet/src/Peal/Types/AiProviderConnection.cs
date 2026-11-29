using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A provider the workspace connected with a key of its own: where it is reached, and that its key is kept. The key is never shown. What the workspace uses it for is `assistant.models`' to say.
/// </summary>
[Serializable]
public record AiProviderConnection : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Where the provider is reached: its own address, or the one the workspace gave, such as a proxy's. Each use's address follows from it.
    /// </summary>
    [JsonPropertyName("baseUrl")]
    public required string BaseUrl { get; set; }

    /// <summary>
    /// Always true: a key is stored. Peal never shows it again.
    /// </summary>
    [JsonPropertyName("keySet")]
    public required bool KeySet { get; set; }

    /// <summary>
    /// Whether the stored key can no longer be read (the server's keys changed). It must then be typed again.
    /// </summary>
    [JsonPropertyName("keyUnreadable")]
    public required bool KeyUnreadable { get; set; }

    /// <summary>
    /// The provider.
    /// </summary>
    [JsonPropertyName("provider")]
    public required AiProvider Provider { get; set; }

    /// <summary>
    /// When the settings were last saved, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public required DateTime UpdatedAt { get; set; }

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
