using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record NewApiKey
{
    /// <summary>
    /// How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.
    /// </summary>
    [JsonPropertyName("expiresInDays")]
    public int? ExpiresInDays { get; set; }

    /// <summary>
    /// The key's name, from 1 to 32 characters.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// What the key may do: one permission at least, and at most what the member creating it may do.
    /// </summary>
    [JsonPropertyName("permissions")]
    public IEnumerable<Permission> Permissions { get; set; } = new List<Permission>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
