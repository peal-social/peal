using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A block of text a workspace keeps to end its posts with. Once added, it is text of the post, counted against each platform's limit.
/// </summary>
[Serializable]
public record Signature : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the signature was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The signature's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Whether new posts that ask for the default signatures (`defaultSignatures`) take it, in its scope. A scope has one default at most.
    /// </summary>
    [JsonPropertyName("isDefault")]
    public required bool IsDefault { get; set; }

    /// <summary>
    /// The signature's name. No other signature of the workspace has it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What it is meant for.
    /// </summary>
    [JsonPropertyName("scope")]
    public required SignatureScope Scope { get; set; }

    /// <summary>
    /// The text it puts under a post's text, after a blank line.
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
