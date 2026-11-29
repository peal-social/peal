using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a workspace requires of its members to reach it.
/// </summary>
[Serializable]
public record WorkspaceSecurity : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many members' accounts do not have two-step verification on. Only a reader who may manage members (member:update) gets it.
    /// </summary>
    [JsonPropertyName("membersWithoutTwoStep")]
    public int? MembersWithoutTwoStep { get; set; }

    /// <summary>
    /// Whether every member's account must have two-step verification on. A member without it is refused the workspace, in the web app, the command line and MCP clients, until they turn it on. API keys are not concerned.
    /// </summary>
    [JsonPropertyName("twoStepRequired")]
    public required bool TwoStepRequired { get; set; }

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
