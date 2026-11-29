using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ListThreadsReviewsRequest
{
    /// <summary>
    /// Lists only the location of this channel.
    /// </summary>
    [JsonIgnore]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many locations to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// `true` lists only the locations with a review waiting for an answer.
    /// </summary>
    [JsonIgnore]
    public ListThreadsReviewsRequestUnanswered? Unanswered { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
