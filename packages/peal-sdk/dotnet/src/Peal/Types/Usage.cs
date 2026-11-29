using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How much of each limit the workspace uses now.
/// </summary>
[Serializable]
public record Usage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The writing assistant's requests today (UTC).
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public required PeriodUsage AssistantRequests { get; set; }

    /// <summary>
    /// The channels connected.
    /// </summary>
    [JsonPropertyName("channels")]
    public required int Channels { get; set; }

    /// <summary>
    /// The bytes of media stored, uploads in progress included.
    /// </summary>
    [JsonPropertyName("mediaStorage")]
    public required long MediaStorage { get; set; }

    /// <summary>
    /// The workspace's members.
    /// </summary>
    [JsonPropertyName("members")]
    public required int Members { get; set; }

    /// <summary>
    /// The posts going out this month (UTC).
    /// </summary>
    [JsonPropertyName("scheduledPosts")]
    public required PeriodUsage ScheduledPosts { get; set; }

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
