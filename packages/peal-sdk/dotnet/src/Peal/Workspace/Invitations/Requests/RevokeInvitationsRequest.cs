using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record RevokeInvitationsRequest
{
    /// <summary>
    /// The invitation's id, as `workspace.invitations.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string InvitationId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
