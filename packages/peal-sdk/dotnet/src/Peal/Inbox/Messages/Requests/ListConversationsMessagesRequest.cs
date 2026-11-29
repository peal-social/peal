using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ListConversationsMessagesRequest
{
    /// <summary>
    /// Lists only the conversations of this channel.
    /// </summary>
    [JsonIgnore]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many conversations to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// `true` lists only the conversations someone wrote in since a member last read them.
    /// </summary>
    [JsonIgnore]
    public ListConversationsMessagesRequestUnread? Unread { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
