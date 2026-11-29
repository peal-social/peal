using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A partner key as listed. Never the key itself, which is shown once.
/// </summary>
[Serializable]
public record PartnerKey : IJsonOnDeserialized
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
    /// The member of the home workspace who made the key. Null once they closed their account or are no longer a member: a partner key stops working once its maker leaves the home workspace or may no longer manage the partner account.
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
    /// What the key may do in each workspace the partner owns.
    /// </summary>
    [JsonPropertyName("permissions")]
    public IEnumerable<Permission> Permissions { get; set; } = new List<Permission>();

    /// <summary>
    /// What the key may do with those workspaces themselves.
    /// </summary>
    [JsonPropertyName("scopes")]
    public IEnumerable<PartnerScope> Scopes { get; set; } = new List<PartnerScope>();

    /// <summary>
    /// The key's first characters, prefix included, to tell keys apart.
    /// </summary>
    [JsonPropertyName("start")]
    public required string Start { get; set; }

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
