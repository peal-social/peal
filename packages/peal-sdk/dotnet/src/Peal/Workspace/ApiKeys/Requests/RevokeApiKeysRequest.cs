using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record RevokeApiKeysRequest
{
    /// <summary>
    /// The key's id, as `workspace.apiKeys.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ApiKeyId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
