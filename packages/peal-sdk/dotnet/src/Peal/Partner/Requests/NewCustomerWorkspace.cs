using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewCustomerWorkspace
{
    /// <summary>
    /// Any text of your choosing, from 1 to 255 characters (a UUID), that makes the request safe to send again for 24 hours.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The partner's own id for its customer, from 1 to 255 characters, unique among the partner's workspaces. None when left out.
    /// </summary>
    [JsonPropertyName("externalId")]
    public string? ExternalId { get; set; }

    /// <summary>
    /// The workspace's name, from 1 to 120 characters.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
