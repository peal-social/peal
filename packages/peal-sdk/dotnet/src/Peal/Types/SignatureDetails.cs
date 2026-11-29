using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A signature's name, text, scope and default, as a member writes them.
/// </summary>
[Serializable]
public record SignatureDetails : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// True to make it the default of its scope, instead of the one that was. Left out, it is no default.
    /// </summary>
    [JsonPropertyName("isDefault")]
    public bool? IsDefault { get; set; }

    /// <summary>
    /// The signature's name: 60 characters at most, on one line, with no spaces at either end. No other signature of the workspace may have it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What it is meant for. Left out, the whole workspace.
    /// </summary>
    [JsonPropertyName("scope")]
    public SignatureScope? Scope { get; set; }

    /// <summary>
    /// The text it adds, 1 to 2000 characters, with no spaces at either end.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
