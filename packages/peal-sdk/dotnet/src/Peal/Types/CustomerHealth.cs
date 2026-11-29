using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What needs attention in one of a partner's customers' workspaces. A section is null where the credential may not read it, and answers zeros when there is nothing to attend.
/// </summary>
[Serializable]
public record CustomerHealth : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The workspace's channels that need attention. Null for a key without `channel:read`.
    /// </summary>
    [JsonPropertyName("channels")]
    public OverviewChannels? Channels { get; set; }

    /// <summary>
    /// The partner's own id for its customer. Null when it gave none.
    /// </summary>
    [JsonPropertyName("externalId")]
    public string? ExternalId { get; set; }

    /// <summary>
    /// The workspace's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The workspace's inbox threads that wait for an answer. Null for a key without `engagement:read`.
    /// </summary>
    [JsonPropertyName("inbox")]
    public OverviewInbox? Inbox { get; set; }

    /// <summary>
    /// The workspace's name.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The workspace's posts that need someone. Null for a key without `post:read`.
    /// </summary>
    [JsonPropertyName("posts")]
    public OverviewPosts? Posts { get; set; }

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
