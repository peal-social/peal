using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Partner_;

[Serializable]
public record NewPartnerKey
{
    /// <summary>
    /// How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.
    /// </summary>
    [JsonPropertyName("expiresInDays")]
    public int? ExpiresInDays { get; set; }

    /// <summary>
    /// The key's name, from 1 to 80 characters.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What the key may do in each workspace the partner owns. Members, invitations, API keys and billing changes are refused (422).
    /// </summary>
    [JsonPropertyName("permissions")]
    public IEnumerable<Permission> Permissions { get; set; } = new List<Permission>();

    /// <summary>
    /// What the key may do with those workspaces themselves.
    /// </summary>
    [JsonPropertyName("scopes")]
    public IEnumerable<PartnerScope> Scopes { get; set; } = new List<PartnerScope>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
