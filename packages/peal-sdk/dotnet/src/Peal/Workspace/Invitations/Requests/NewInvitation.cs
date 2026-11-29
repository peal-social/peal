using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record NewInvitation
{
    /// <summary>
    /// The address to invite, 254 characters at most. Peal emails the invitation's link there.
    /// </summary>
    [JsonPropertyName("email")]
    public required string Email { get; set; }

    /// <summary>
    /// The role the invitee gets on joining. Only owners invite owners.
    /// </summary>
    [JsonPropertyName("role")]
    public required Role Role { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
