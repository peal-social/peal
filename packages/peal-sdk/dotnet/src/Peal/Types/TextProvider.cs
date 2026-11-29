using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The text provider a workspace brought: the API it speaks, where its drafts go and which model is asked. Its key is never shown.
/// </summary>
[Serializable]
public record TextProvider : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Where the provider is reached, a public HTTPS address of 2048 characters at most. The drafts go there.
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
    /// The API the provider speaks.
    /// </summary>
    [JsonPropertyName("kind")]
    public required TextProviderKind Kind { get; set; }

    /// <summary>
    /// The model the provider is asked for.
    /// </summary>
    [JsonPropertyName("model")]
    public required string Model { get; set; }

    /// <summary>
    /// The provider by name. One saved before providers had names reads as its kind's: `anthropic`, else `openai-compatible`.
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
