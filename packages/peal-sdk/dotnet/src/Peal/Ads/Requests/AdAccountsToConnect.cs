using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AdAccountsToConnect
{
    /// <summary>
    /// The sign-in's id, as `listConnections` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ConnectionId { get; set; }

    /// <summary>
    /// The ids at the network of the accounts to connect, as `reachableAccounts` answers them (`externalId`): 1 to 25.
    /// </summary>
    [JsonPropertyName("externalIds")]
    public IEnumerable<string> ExternalIds { get; set; } = new List<string>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
