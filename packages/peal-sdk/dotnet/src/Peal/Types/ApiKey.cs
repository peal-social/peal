using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An API key as listed. Never the key itself, which is shown once.
/// </summary>
[Serializable]
public record ApiKey : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the key was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The member who made the key. Null for a key made before Peal recorded who made each key, or whose maker is no longer a member: a member's keys stop working once they leave the workspace.
    /// </summary>
    [JsonPropertyName("createdBy")]
    public ApiKeyMaker? CreatedBy { get; set; }

    /// <summary>
    /// When the key stops working, in UTC (ISO 8601). Null for a key that works until it is revoked.
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public DateTime? ExpiresAt { get; set; }

    /// <summary>
    /// The key's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The key's name.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What the key may do.
    /// </summary>
    [JsonPropertyName("permissions")]
    public IEnumerable<Permission> Permissions { get; set; } = new List<Permission>();

    /// <summary>
    /// The key's first characters, prefix included, to tell keys apart. Null when none were kept.
    /// </summary>
    [JsonPropertyName("start")]
    public string? Start { get; set; }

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
