using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A private conversation of a channel's account with other accounts.
/// </summary>
[Serializable]
public record InboxConversation : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel whose account is in the conversation.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The conversation's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// When someone other than the account last wrote, in UTC (ISO 8601). Null when nobody did in the messages Peal keeps.
    /// </summary>
    [JsonPropertyName("lastIncomingAt")]
    public DateTime? LastIncomingAt { get; set; }

    /// <summary>
    /// When the latest message was sent, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("lastMessageAt")]
    public required DateTime LastMessageAt { get; set; }

    /// <summary>
    /// How many of its messages Peal keeps, from anyone.
    /// </summary>
    [JsonPropertyName("messages")]
    public required int Messages { get; set; }

    /// <summary>
    /// The other accounts in the conversation.
    /// </summary>
    [JsonPropertyName("participants")]
    public IEnumerable<InboxParticipant> Participants { get; set; } = new List<InboxParticipant>();

    /// <summary>
    /// When a member last read or answered the conversation, in UTC (ISO 8601). Null if nobody did.
    /// </summary>
    [JsonPropertyName("readAt")]
    public DateTime? ReadAt { get; set; }

    /// <summary>
    /// Whether the account has yet to accept the conversation on the platform. Answering accepts it.
    /// </summary>
    [JsonPropertyName("request")]
    public required bool Request { get; set; }

    /// <summary>
    /// Whether someone wrote since a member last read or answered it.
    /// </summary>
    [JsonPropertyName("unread")]
    public required bool Unread { get; set; }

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
