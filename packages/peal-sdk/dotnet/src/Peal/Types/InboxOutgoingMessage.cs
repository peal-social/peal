using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A private message sent from Peal to a conversation, as the channel's account.
/// </summary>
[Serializable]
public record InboxOutgoingMessage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The user id of the member who wrote it. Null for an API key, and once their account is closed.
    /// </summary>
    [JsonPropertyName("authorId")]
    public string? AuthorId { get; set; }

    /// <summary>
    /// The id of the conversation it went to.
    /// </summary>
    [JsonPropertyName("conversationId")]
    public required string ConversationId { get; set; }

    /// <summary>
    /// When the message was written, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The message's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The message's id on the platform. Null until it went out, and when a member confirmed it by hand.
    /// </summary>
    [JsonPropertyName("platformMessageId")]
    public string? PlatformMessageId { get; set; }

    /// <summary>
    /// Why it failed or is unconfirmed. Null otherwise.
    /// </summary>
    [JsonPropertyName("reason")]
    public InboxOutgoingMessageReason? Reason { get; set; }

    /// <summary>
    /// When it was sent, failed or left unconfirmed, in UTC (ISO 8601). Null while it is on its way.
    /// </summary>
    [JsonPropertyName("settledAt")]
    public DateTime? SettledAt { get; set; }

    /// <summary>
    /// Where the message stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required InboxOutgoingMessageStatus Status { get; set; }

    /// <summary>
    /// What went out, mentions included.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
