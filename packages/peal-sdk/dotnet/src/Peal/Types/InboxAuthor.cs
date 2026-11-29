using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Who wrote a comment, as their platform shows them publicly. Peal reads and keeps nothing else of them.
/// </summary>
[Serializable]
public record InboxAuthor : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The name they show. Null when the platform gives none, as on LinkedIn.
    /// </summary>
    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    /// <summary>
    /// Their handle on the platform. Empty where the platform gives none, as on Facebook.
    /// </summary>
    [JsonPropertyName("handle")]
    public required string Handle { get; set; }

    /// <summary>
    /// Their id on the platform. On LinkedIn, a URN: `urn:li:person:…`, or `urn:li:organization:…` for a page.
    /// </summary>
    [JsonPropertyName("platformId")]
    public required string PlatformId { get; set; }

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
