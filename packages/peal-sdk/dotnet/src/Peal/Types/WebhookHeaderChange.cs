using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A header in a change of an endpoint's list. Without `value`, it keeps the value the endpoint has under that name.
/// </summary>
[Serializable]
public record WebhookHeaderChange : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The header's name: an HTTP token of 64 characters at most, neither one Peal sets nor one that changes how the request is delivered.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The header's value: visible ASCII on one line, 1024 characters at most, spaces inside it but at neither end. Write-only: sent with each delivery, never shown again. Left out, the header keeps the value the endpoint has under that name, whatever its case.
    /// </summary>
    [JsonPropertyName("value")]
    public string? Value { get; set; }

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
