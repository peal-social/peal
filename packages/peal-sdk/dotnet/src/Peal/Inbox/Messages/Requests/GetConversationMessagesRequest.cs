using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record GetConversationMessagesRequest
{
    /// <summary>
    /// The id of the conversation, as `inbox.messages.listConversations` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ConversationId { get; set; }

    /// <summary>
    /// The `nextCursor` of the previous page, for older messages. Left out, the latest.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many messages to answer, from 1 to 100. 100 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
