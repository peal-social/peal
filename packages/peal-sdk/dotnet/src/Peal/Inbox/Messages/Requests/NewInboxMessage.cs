using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record NewInboxMessage
{
    /// <summary>
    /// The id of the conversation, as `inbox.messages.listConversations` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ConversationId { get; set; }

    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, new for each message. Sent again within 24 hours with the same conversation and text, it answers what the first request made and makes nothing more.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The message, in plain text: 1 to 5000 characters without a NUL character, and no longer than the platform takes.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
