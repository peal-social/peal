using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ChannelMove
{
    /// <summary>
    /// The workspace's id, as `partner.listWorkspaces` answers it.
    /// </summary>
    [JsonIgnore]
    public required string WorkspaceId { get; set; }

    /// <summary>
    /// The id of the channel to move, in that workspace.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// Any text of your choosing, from 1 to 255 characters (a UUID), that makes the request safe to send again for 24 hours.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The id of the workspace the channel goes to, which the partner owns.
    /// </summary>
    [JsonPropertyName("toWorkspaceId")]
    public required string ToWorkspaceId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
