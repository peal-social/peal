using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A company page a LinkedIn post names. LinkedIn links it where the post's text holds `@` followed by its name.
/// </summary>
[Serializable]
public record LinkedInMention : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The page's full name, exactly as the `linkedinOrganizations` lookup answers it, 200 UTF-16 code units at most.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The page's URN, `urn:li:organization:&lt;id&gt;`, 64 characters at most.
    /// </summary>
    [JsonPropertyName("urn")]
    public required string Urn { get; set; }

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
