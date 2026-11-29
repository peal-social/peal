using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ListThreadsCommentsRequest
{
    /// <summary>
    /// Lists only the threads of this channel.
    /// </summary>
    [JsonIgnore]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many threads to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Lists only the threads of this post.
    /// </summary>
    [JsonIgnore]
    public string? PostId { get; set; }

    /// <summary>
    /// `true` lists only the threads with a comment waiting for an answer.
    /// </summary>
    [JsonIgnore]
    public ListThreadsCommentsRequestUnanswered? Unanswered { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
