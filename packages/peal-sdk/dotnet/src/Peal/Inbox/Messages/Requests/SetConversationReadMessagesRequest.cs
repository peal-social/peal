using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record SetConversationReadMessagesRequest
{
    /// <summary>
    /// The id of the conversation, as `inbox.messages.listConversations` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ConversationId { get; set; }

    /// <summary>
    /// `true` marks the conversation read; `false` marks it unread again.
    /// </summary>
    [JsonPropertyName("read")]
    public required bool Read { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
