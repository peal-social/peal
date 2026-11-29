using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record CustomerWorkspaceChange
{
    /// <summary>
    /// The workspace's id, as `partner.listWorkspaces` answers it.
    /// </summary>
    [JsonIgnore]
    public required string WorkspaceId { get; set; }

    /// <summary>
    /// The partner's own id for its customer, from 1 to 255 characters, unique among the partner's workspaces. Null removes it.
    /// </summary>
    [JsonPropertyName("externalId")]
    public string? ExternalId { get; set; }

    /// <summary>
    /// The workspace's name, from 1 to 120 characters.
    /// </summary>
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
