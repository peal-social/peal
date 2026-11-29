using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ReachableAccountsAdsRequest
{
    /// <summary>
    /// The sign-in's id, as `listConnections` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ConnectionId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
