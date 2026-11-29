using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A LinkedIn page a post can name: a mention takes its `name`, as it is, and its `urn`.
/// </summary>
[Serializable]
public record LinkedInOrganization : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The page's full name. A mention takes it exactly as it is.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The page's URN, `urn:li:organization:&lt;id&gt;`, which a mention takes.
    /// </summary>
    [JsonPropertyName("urn")]
    public required string Urn { get; set; }

    /// <summary>
    /// The name in the page's address. Null when LinkedIn gives none.
    /// </summary>
    [JsonPropertyName("vanityName")]
    public string? VanityName { get; set; }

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
