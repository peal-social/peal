using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a plan allows a workspace, limit by limit.
/// </summary>
[Serializable]
public record PlanAllowances : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many requests the writing assistant takes a day (UTC). Null for no limit.
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public long? AssistantRequests { get; set; }

    /// <summary>
    /// How many channels may be connected. Null for no limit.
    /// </summary>
    [JsonPropertyName("channels")]
    public long? Channels { get; set; }

    /// <summary>
    /// How many bytes of media may be stored, uploads in progress included. Null for no limit.
    /// </summary>
    [JsonPropertyName("mediaStorage")]
    public long? MediaStorage { get; set; }

    /// <summary>
    /// How many members the workspace may have, pending invitations counted when inviting. Null for no limit.
    /// </summary>
    [JsonPropertyName("members")]
    public long? Members { get; set; }

    /// <summary>
    /// How many posts may go out in a calendar month (UTC). Null for no limit.
    /// </summary>
    [JsonPropertyName("scheduledPosts")]
    public long? ScheduledPosts { get; set; }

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
