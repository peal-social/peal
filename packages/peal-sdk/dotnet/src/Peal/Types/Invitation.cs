using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An invitation to join the workspace, still waiting for an answer.
/// </summary>
[Serializable]
public record Invitation : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the invitation was sent, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The address the invitation was sent to.
    /// </summary>
    [JsonPropertyName("email")]
    public required string Email { get; set; }

    /// <summary>
    /// When the invitation's link stops working, in UTC (ISO 8601). An invitation past it stays pending until it is sent again or revoked.
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public required DateTime ExpiresAt { get; set; }

    /// <summary>
    /// The invitation's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The user id of the member who sent the invitation.
    /// </summary>
    [JsonPropertyName("inviterId")]
    public required string InviterId { get; set; }

    /// <summary>
    /// The role the invitee gets on joining: `owner`, `admin`, `editor`, `contributor` or `viewer`.
    /// </summary>
    [JsonPropertyName("role")]
    public required string Role { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
