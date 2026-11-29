using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Someone who belongs to the workspace, with their role there.
/// </summary>
[Serializable]
public record WorkspaceMember : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What removing the member or changing their role would revoke of the API keys they made. Only a reader who may manage members (member:update) gets it.
    /// </summary>
    [JsonPropertyName("apiKeysAtStake")]
    public ApiKeysAtStake? ApiKeysAtStake { get; set; }

    /// <summary>
    /// The member's email address.
    /// </summary>
    [JsonPropertyName("email")]
    public required string Email { get; set; }

    /// <summary>
    /// When the member joined the workspace, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("joinedAt")]
    public required DateTime JoinedAt { get; set; }

    /// <summary>
    /// The member's name.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The member's role in the workspace: `owner`, `admin`, `editor`, `contributor` or `viewer`.
    /// </summary>
    [JsonPropertyName("role")]
    public required string Role { get; set; }

    /// <summary>
    /// Whether the member's account has two-step verification on. Only a reader who may manage members (member:update) gets it.
    /// </summary>
    [JsonPropertyName("twoStepEnabled")]
    public bool? TwoStepEnabled { get; set; }

    /// <summary>
    /// The id of the member's user account.
    /// </summary>
    [JsonPropertyName("userId")]
    public required string UserId { get; set; }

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
